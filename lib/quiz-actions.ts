"use server";

import { UserError, dbError } from "@/lib/user-error";
import { parseEastern } from "@/lib/eastern";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  assertCanAdministerForGroup,
  assertCanCreateForGroup,
} from "@/lib/commissioner";
import { createServiceClient } from "@/lib/supabase/service";
import {
  ANSWER_LIMIT_MS,
  QUIZ_CATEGORIES,
  QUIZ_COUNTS,
  QUIZ_DIFFICULTIES,
  QUIZ_WINNER_POINTS,
  TRIVIA_RATE_LIMIT_MESSAGE,
  TRIVIA_UNAVAILABLE_MESSAGE,
  assembleTriviaSet,
  bankCategoryFor,
  createBankPuller,
  createOpenTdbPuller,
  createTriviaApiPuller,
  decodeEntities,
  gradeAnswer,
  pickQuizWinners,
  shuffle,
  toServedQuestion,
  triviaApiCategoryFor,
  triviaShortMessage,
  type QuizQuestionRow,
  type ServedQuestion,
  type TriviaPuller,
  type TriviaSetFailure,
} from "@/lib/quiz";

// ------------------------------------------------------------- the Hot Seat
// Millionaire-style quiz: the commish freezes a question set at creation
// (The Trivia API, with Open Trivia DB and a built-in bank behind it),
// every member plays ONE solo run against it before the quiz closes,
// 15 seconds a question. The server is the referee: it
// serves questions one at a time, stamps served_at in the DB, and grades
// against the frozen answer. quiz_questions is deny-all under RLS (see
// migration 025), so the only reads of it happen here, through the
// service-role client, after the session client has authenticated the
// user and verified membership / run ownership. A served question's
// payload is built by toServedQuestion — the correct answer is never in
// it. It only comes back AFTER an answer is recorded, to power the
// right/wrong flash on a question that player has already burned.
//
// Runs, answers and winners are WRITTEN only through the service client,
// after the same checks: a player who could update their own run row
// could simply hand themselves a perfect score (migration 035).

type SessionClient = Awaited<ReturnType<typeof createClient>>;

async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  return { supabase, user };
}

// Same gate as pool creation: any group member can create (the creator
// is the quiz's commish); non-members get bounced.
async function memberRole(supabase: SessionClient, groupId: string, userId: string) {
  const { data } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new UserError("You're not in this group.");
  return data.role as "admin" | "member";
}

// datetime-local has no timezone; every lock in the app is Eastern.
// (Same helper as pickem-actions.)
function parseEasternLock(raw: string): Date {
  const d = parseEastern(raw);
  if (!d) throw new UserError("That close time doesn't parse.");
  return d;
}

async function loadQuiz(supabase: SessionClient, quizId: string) {
  const { data: quiz, error } = await supabase
    .from("quizzes")
    .select("*")
    .eq("id", quizId)
    .single();
  if (error || !quiz) throw new UserError("Quiz not found.");
  return quiz as any;
}

// The one place question rows are read. Service role, server-only, and
// only ever called with ids the action itself resolved from a verified
// run — never with anything the client sent beyond the run id.
async function loadQuestion(quizId: string, idx: number): Promise<QuizQuestionRow> {
  const service = createServiceClient();
  const { data, error } = await service
    .from("quiz_questions")
    .select("id, idx, question, correct_answer, choices")
    .eq("quiz_id", quizId)
    .eq("idx", idx)
    .single();
  if (error || !data) throw new UserError("That question is missing — tell the commish.");
  return data as QuizQuestionRow;
}

// Stamp the clock and hand the player their question (answer-free).
async function serve(
  supabase: SessionClient,
  run: any,
  questionCount: number
): Promise<ServedQuestion> {
  const row = await loadQuestion(run.quiz_id, run.current_idx);
  const { error } = await createServiceClient()
    .from("quiz_runs")
    .update({ served_at: new Date().toISOString() })
    .eq("id", run.id);
  if (error) throw dbError(error);
  return toServedQuestion(row, questionCount);
}

// ------------------------------------------------------------------ create
export async function createQuiz(groupId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const role = await memberRole(supabase, groupId, user.id);
  assertCanCreateForGroup(user, role);

  const title = String(formData.get("title") ?? "").trim() || "Quiz Night";
  const category = QUIZ_CATEGORIES.find(
    (c) => c.label === String(formData.get("category") ?? "Mixed")
  );
  if (!category) throw new UserError("That category isn't on the list.");
  const difficulty = String(formData.get("difficulty") ?? "medium");
  if (!(QUIZ_DIFFICULTIES as readonly string[]).includes(difficulty)) {
    throw new UserError("Pick easy, medium or hard.");
  }
  const count = parseInt(String(formData.get("count") ?? "10"), 10);
  if (!(QUIZ_COUNTS as readonly number[]).includes(count)) {
    throw new UserError("Pick 5, 10 or 15 questions.");
  }
  const closeAt = parseEasternLock(String(formData.get("close_at") ?? ""));
  if (closeAt.getTime() <= Date.now()) throw new UserError("Close time has to be in the future.");

  // Fetch and freeze. Anything short of the full set — bank down, a
  // combo with too few questions — fails creation outright; a silently
  // short quiz would grade everyone's run against different totals.
  // The supply strategy itself (ONE amount=50 pull with no difficulty
  // param, selection by each row's own difficulty label, a single
  // difficulty-specific fallback, one rate-limit retry — and why the
  // old burst of small fetches starved live) lives in assembleTriviaSet
  // in lib/quiz.ts; this just hands it the real pullers.
  //
  // Live sources run in order: The Trivia API first (primary since
  // 2026-11-06 — curated questions, after OpenTDB's community supply
  // kept surfacing random obscurities), then OpenTDB. The first source
  // that assembles the full set wins; if neither can, the built-in
  // bank gets its turn below, and the most informative live failure is
  // the one that surfaces ("short" — the services answered but ran
  // thin — beats a generic outage or rate-limit). One exception:
  // Video Games is the one quiz category The Trivia API doesn't carry
  // (its pull would silently serve mixed questions), so OpenTDB leads
  // there — a games quiz should be about games.
  const triviaApiPull = createTriviaApiPuller({
    fetchImpl: fetch,
    category: triviaApiCategoryFor(category.label),
  });
  const openTdbPull = createOpenTdbPuller({ fetchImpl: fetch, categoryId: category.id });
  const livePullers: TriviaPuller[] =
    category.label === "Video Games"
      ? [openTdbPull, triviaApiPull]
      : [triviaApiPull, openTdbPull];
  let results: any[] = [];
  let failure: TriviaSetFailure | null = null;
  for (const pull of livePullers) {
    const attempt = await assembleTriviaSet({ count, difficulty, pull });
    if (!attempt.failure && attempt.results.length === count) {
      results = attempt.results;
      failure = null;
      break;
    }
    if (failure == null || (failure !== "short" && attempt.failure === "short")) {
      failure = attempt.failure;
      results = attempt.results;
    }
  }
  if (failure) {
    // Built-in bank fallback: whenever the live supply can't build the
    // set — bank down (2026-10-29: OpenTDB stopped answering entirely
    // and creation died), rate-limited past the retry, or too thin —
    // assemble the same set from the 100 hand-written questions that
    // ship with the app (lib/trivia-bank.ts) before failing the create.
    // The bank holds easy/medium only, so a Hard quiz quietly builds
    // from the Medium blend rather than not building at all. If the
    // bank can't fill it either, the ORIGINAL failure is what surfaces.
    const bankPull = createBankPuller({ bank: bankCategoryFor(category.label) });
    const fb = await assembleTriviaSet({
      count,
      difficulty: difficulty === "hard" ? "medium" : difficulty,
      pull: bankPull,
    });
    if (!fb.failure && fb.results.length === count) {
      results = fb.results;
      failure = null;
    }
  }
  if (failure === "rate_limited") throw new UserError(TRIVIA_RATE_LIMIT_MESSAGE);
  if (failure === "unavailable") throw new UserError(TRIVIA_UNAVAILABLE_MESSAGE);
  if (failure === "short" || results.length !== count) {
    throw new UserError(triviaShortMessage(results.length, count, category.label));
  }

  const questions = results.map((r, idx) => {
    const question = decodeEntities(String(r?.question ?? "")).trim();
    const correct = decodeEntities(String(r?.correct_answer ?? "")).trim();
    const incorrect = (Array.isArray(r?.incorrect_answers) ? r.incorrect_answers : []).map(
      (a: unknown) => decodeEntities(String(a ?? "")).trim()
    );
    if (!question || !correct || incorrect.length !== 3 || incorrect.some((a: string) => !a)) {
      throw new UserError("The trivia service sent a broken question — try again.");
    }
    // Frozen set of four; the serve-time shuffle is per run. (Shuffled
    // once here too so the stored order carries no tell.)
    return {
      idx,
      question,
      correct_answer: correct,
      choices: shuffle([correct, ...incorrect]),
    };
  });

  const { data: quiz, error } = await supabase
    .from("quizzes")
    .insert({
      group_id: groupId,
      title,
      category_label: category.label,
      difficulty,
      question_count: count,
      close_at: closeAt.toISOString(),
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error) throw dbError(error);

  // Insert-only RLS policy (creator) covers this; no .select(), so no
  // read path is needed or granted.
  const { error: qErr } = await supabase
    .from("quiz_questions")
    .insert(questions.map((q) => ({ quiz_id: quiz.id, ...q })));
  if (qErr) {
    // Don't leave a question-less quiz behind.
    await supabase.from("quizzes").delete().eq("id", quiz.id);
    throw dbError(qErr);
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}/quiz/${quiz.id}`);
}

// -------------------------------------------------------------------- play
export interface StartResult {
  runId: string;
  question: ServedQuestion;
}

// Start a run — or resume the one you already have. One run per member,
// ever: a finished run can never restart. Resuming re-serves the current
// question with a fresh clock (you still have to answer THAT question;
// per-answer time is capped, so bailing out buys no real advantage).
export async function startQuizRun(quizId: string): Promise<StartResult> {
  const { supabase, user } = await getUser();
  const quiz = await loadQuiz(supabase, quizId);
  await memberRole(supabase, quiz.group_id, user.id);
  if (new Date(quiz.close_at).getTime() <= Date.now()) {
    throw new UserError("This quiz has closed.");
  }

  const { data: existing } = await supabase
    .from("quiz_runs")
    .select("*")
    .eq("quiz_id", quizId)
    .eq("user_id", user.id)
    .maybeSingle();

  let run = existing as any;
  if (run?.finished_at) throw new UserError("You've already played this quiz — one run each.");
  if (run && run.current_idx >= quiz.question_count) {
    // Crashed mid-finish once — close it out rather than strand it.
    await createServiceClient()
      .from("quiz_runs")
      .update({ finished_at: new Date().toISOString(), served_at: null })
      .eq("id", run.id);
    throw new UserError("You've already played this quiz — one run each.");
  }
  if (!run) {
    const { data: created, error } = await createServiceClient()
      .from("quiz_runs")
      .insert({ quiz_id: quizId, user_id: user.id })
      .select("*")
      .single();
    if (error || !created) {
      // Lost a double-tap race against the unique constraint — pick up
      // the run that won.
      const { data: again } = await supabase
        .from("quiz_runs")
        .select("*")
        .eq("quiz_id", quizId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!again) throw new Error(error?.message ?? "Couldn't start your run.");
      if ((again as any).finished_at) {
        throw new UserError("You've already played this quiz — one run each.");
      }
      run = again;
    } else {
      run = created;
    }
  }

  const question = await serve(supabase, run, quiz.question_count);
  return { runId: run.id, question };
}

export interface AnswerResult {
  correct: boolean;
  correctAnswer: string;
  timedOut: boolean;
  msUsed: number;
  next: ServedQuestion | null;
  summary: { correctCount: number; totalMs: number; questionCount: number } | null;
}

// Answer the question currently on the clock. The server's served_at is
// the only clock that counts: past 17s (15 + grace) it's a timeout and
// wrong, whatever was picked. Idempotent against double-submits — an
// answer row that already exists wins, and the run just advances.
export async function answerQuizQuestion(
  runId: string,
  chosenRaw: string | null
): Promise<AnswerResult> {
  const { supabase, user } = await getUser();

  const { data: runRow } = await supabase
    .from("quiz_runs")
    .select("*")
    .eq("id", runId)
    .single();
  if (!runRow) throw new UserError("Run not found.");
  const run = runRow as any;
  if (run.user_id !== user.id) throw new UserError("That's not your run.");
  if (run.finished_at) throw new UserError("That run is already finished.");
  if (!run.served_at) throw new UserError("No question is on the clock — reload to keep playing.");

  const quiz = await loadQuiz(supabase, run.quiz_id);
  const row = await loadQuestion(run.quiz_id, run.current_idx);
  const chosen = chosenRaw == null ? null : String(chosenRaw);

  const { data: priorRow } = await supabase
    .from("quiz_answers")
    .select("*")
    .eq("run_id", run.id)
    .eq("question_id", row.id)
    .maybeSingle();

  let verdict: { timedOut: boolean; correct: boolean; msUsed: number };
  if (priorRow) {
    const prior = priorRow as any;
    verdict = {
      correct: Boolean(prior.correct),
      msUsed: Number(prior.ms_used) || 0,
      timedOut: !prior.correct && Number(prior.ms_used) >= ANSWER_LIMIT_MS,
    };
  } else {
    verdict = gradeAnswer({
      servedAtMs: new Date(run.served_at).getTime(),
      nowMs: Date.now(),
      chosen,
      correctAnswer: row.correct_answer,
    });
    const { error: aErr } = await createServiceClient().from("quiz_answers").insert({
      run_id: run.id,
      question_id: row.id,
      chosen,
      correct: verdict.correct,
      ms_used: verdict.msUsed,
    });
    if (aErr) throw dbError(aErr);
  }

  // Counters are recomputed from the answer rows, never incremented —
  // the rows are the truth, so a crashed or retried answer can't drift
  // the run's score.
  const { data: answerRows } = await supabase
    .from("quiz_answers")
    .select("correct, ms_used")
    .eq("run_id", run.id);
  const correctCount = ((answerRows ?? []) as any[]).filter((a) => a.correct).length;
  const totalMs = ((answerRows ?? []) as any[]).reduce(
    (sum, a) => sum + (Number(a.ms_used) || 0),
    0
  );

  const nextIdx = (run.current_idx as number) + 1;
  const finished = nextIdx >= (quiz.question_count as number);
  const { error: uErr } = await createServiceClient()
    .from("quiz_runs")
    .update({
      current_idx: nextIdx,
      correct_count: correctCount,
      total_ms: totalMs,
      served_at: null,
      finished_at: finished ? new Date().toISOString() : null,
    })
    .eq("id", run.id);
  if (uErr) throw dbError(uErr);

  revalidatePath(`/groups/${quiz.group_id}/quiz/${quiz.id}`);

  if (finished) {
    return {
      correct: verdict.correct,
      correctAnswer: row.correct_answer,
      timedOut: verdict.timedOut,
      msUsed: verdict.msUsed,
      next: null,
      summary: {
        correctCount,
        totalMs,
        questionCount: quiz.question_count,
      },
    };
  }

  const next = await serve(
    supabase,
    { ...run, current_idx: nextIdx },
    quiz.question_count
  );
  return {
    correct: verdict.correct,
    correctAnswer: row.correct_answer,
    timedOut: verdict.timedOut,
    msUsed: verdict.msUsed,
    next,
    summary: null,
  };
}

// ------------------------------------------------------------------- award
// Once the quiz has closed, the commish crowns the top finished run(s):
// most correct, fastest total time breaking it. An exact tie on BOTH is
// a dead heat — co-winners, 1 pt each on the lifetime board, same as
// pick'em. One-shot: any quiz_winners row means it's done.
export async function awardQuizWinner(quizId: string) {
  const { supabase, user } = await getUser();
  const quiz = await loadQuiz(supabase, quizId);
  const role = await memberRole(supabase, quiz.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (quiz.created_by !== user.id) throw new UserError("Only the commish awards the winner.");
  if (new Date(quiz.close_at).getTime() > Date.now()) {
    throw new UserError("The quiz hasn't closed yet.");
  }

  const { data: already } = await supabase
    .from("quiz_winners")
    .select("user_id")
    .eq("quiz_id", quizId);
  if ((already ?? []).length > 0) throw new UserError("This quiz already has a winner.");

  const { data: runs } = await supabase
    .from("quiz_runs")
    .select("user_id, correct_count, total_ms, finished_at")
    .eq("quiz_id", quizId);
  const winners = pickQuizWinners((runs ?? []) as any[]);
  if (winners.length === 0) throw new UserError("Nobody finished a run — nothing to award.");

  const { error } = await createServiceClient()
    .from("quiz_winners")
    .insert(winners.map((user_id) => ({ quiz_id: quizId, user_id, points: QUIZ_WINNER_POINTS })));
  if (error) throw dbError(error);

  revalidatePath(`/groups/${quiz.group_id}/quiz/${quizId}`);
  revalidatePath(`/groups/${quiz.group_id}`);
}
