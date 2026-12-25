"use server";

import { UserError, dbError } from "@/lib/user-error";
import { parseEastern } from "@/lib/eastern";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  assertCanAdministerForGroup,
  assertCanCreateForGroup,
} from "@/lib/commissioner";
import { notifyPickemPoolOpen } from "@/lib/pool-push";
import { CONFIDENCE_PICK_COUNT } from "@/lib/pickem-scoring";

// ------------------------------------------------------------- pick'em pools
// Pick winners, not players. The slate of games comes from the games table
// (API-fed); the commish picks which games are in at creation. Standard
// variant v1: 1 point per correct pick. Picks lock at the pool's lock time,
// and each game's own kickoff locks that game individually.

async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  return { supabase, user };
}

async function memberRole(
  supabase: Awaited<ReturnType<typeof createClient>>,
  groupId: string,
  userId: string
) {
  const { data } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new UserError("You're not in this group.");
  return data.role as "admin" | "member";
}

// Playing a pool takes group membership OR a guest seat in that pool
// (open pools, migration 022). Creating pools stays members-only — this
// only gates pick/entry actions on a pool that already exists.
async function assertPoolAccess(
  supabase: Awaited<ReturnType<typeof createClient>>,
  groupId: string,
  poolId: string,
  userId: string
) {
  const { data: membership } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (membership) return membership.role as "admin" | "member";
  const { data: guest } = await supabase
    .from("pool_guests")
    .select("id")
    .eq("pool_type", "pickem")
    .eq("pool_id", poolId)
    .eq("user_id", userId)
    .maybeSingle();
  if (guest) return "guest" as const;
  throw new UserError("You're not in this group.");
}

// datetime-local has no timezone; every lock in the app is Eastern.
function parseEasternLock(raw: string): Date {
  const d = parseEastern(raw);
  if (!d) throw new UserError("That lock time doesn't parse.");
  return d;
}

async function loadPickemPool(poolId: string) {
  const { supabase } = await getUser();
  const { data: pool, error } = await supabase
    .from("pickem_pools")
    .select("*")
    .eq("id", poolId)
    .single();
  if (error || !pool) throw new UserError("Pool not found.");
  return { supabase, pool: pool as any };
}

export async function createPickemPool(groupId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const role = await memberRole(supabase, groupId, user.id);
  assertCanCreateForGroup(user, role);

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const week = parseInt(String(formData.get("week") ?? ""), 10);
  const season = parseInt(String(formData.get("season") ?? ""), 10);
  // Blank is legitimate now: the form leaves the lock empty when the
  // slate was empty (and iOS shows a phantom "now" in an empty
  // datetime-local field), so a missing lock falls back to the default
  // computed off the selected games below instead of a parse error.
  const lockRaw = String(formData.get("lock_at") ?? "").trim();
  const variant = String(formData.get("variant") ?? "standard");
  const isPublic = formData.get("is_public") != null;
  // Against the spread is a standard/confidence grading mode (migration
  // 023): picks grade against the line frozen at creation, not straight
  // up. Meaningless for over/under, so it's standard/confidence-only.
  const useSpread =
    (variant === "standard" || variant === "confidence") &&
    formData.get("use_spread") != null;

  if (!name) throw new UserError("Give your pool a name.");
  if (!["standard", "over_under", "confidence"].includes(variant)) {
    throw new UserError("That variant isn't playable yet.");
  }

  const gameIds = [...new Set(formData.getAll("game_ids").map(String))].filter(Boolean);
  if (gameIds.length === 0) throw new UserError("Pick at least one game for the slate.");

  // Only link games that actually exist in the games table. For an ATS
  // pool this also reads each game's current line — the one frozen onto
  // the pool below. games.spread is the live DraftKings number; null
  // until the book posts one for that game. starts_at is read for the
  // blank-lock fallback below.
  const { data: games } = await supabase
    .from("games")
    .select("id, spread, starts_at")
    .in("id", gameIds);
  const gameRows = (games ?? []) as any[];
  const validIds = new Set(gameRows.map((g) => g.id));
  const spreadById = new Map<string, number | null>(
    gameRows.map((g) => {
      const s = g.spread == null ? null : Number(g.spread);
      return [g.id, Number.isFinite(s as number) ? (s as number) : null] as [
        string,
        number | null,
      ];
    })
  );
  const linked = gameIds.filter((id) => validIds.has(id));
  if (linked.length === 0) throw new UserError("Those games aren't in the slate anymore.");
  // Top 5 Confidence is pick-5-of-the-slate: the slate has to hold at
  // least 5 games or nobody can fill a card.
  if (variant === "confidence" && linked.length < CONFIDENCE_PICK_COUNT) {
    throw new UserError(
      `A Top 5 pool needs at least ${CONFIDENCE_PICK_COUNT} games on the slate.`
    );
  }

  // The lock. A supplied time keeps the old validation (must parse, must
  // be in the future). A blank one — the form sends blank when the slate
  // was empty — takes the same default the form promises, computed off
  // the selected games: last tip-off for confidence, first kickoff
  // otherwise (mirrors defaultLock in pickem-form.tsx). The future check
  // still applies to the computed value, so a stale form can't create a
  // pool whose games already tipped off.
  let lockAt: Date;
  if (lockRaw) {
    lockAt = parseEasternLock(lockRaw);
    if (lockAt.getTime() <= Date.now()) throw new UserError("Lock time has to be in the future.");
  } else {
    const starts = gameRows
      .filter((g) => validIds.has(g.id))
      .map((g) => new Date(g.starts_at).getTime())
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    if (starts.length === 0) throw new UserError("Those games aren't in the slate anymore.");
    lockAt = new Date(
      variant === "confidence" ? starts[starts.length - 1] : starts[0]
    );
    if (lockAt.getTime() <= Date.now()) {
      throw new UserError("Those games have already started — pick games that haven't tipped off yet.");
    }
  }

  const { data: pool, error } = await supabase
    .from("pickem_pools")
    .insert({
      group_id: groupId,
      name,
      description,
      variant,
      season: Number.isFinite(season) ? season : null,
      week: Number.isFinite(week) ? week : null,
      lock_at: lockAt.toISOString(),
      is_public: isPublic,
      use_spread: useSpread,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error) throw dbError(error);

  // ATS pools freeze each game's line right here: lines move all week,
  // and everyone in the pool has to grade against the same number.
  const { error: gErr } = await supabase
    .from("pickem_pool_games")
    .insert(
      linked.map((game_id) => ({
        pool_id: pool.id,
        game_id,
        spread: useSpread ? (spreadById.get(game_id) ?? null) : null,
      }))
    );
  if (gErr) throw dbError(gErr);

  // Pool-open push (phase 1): everyone entered except the creator
  // hears picks are open. notifyPickemPoolOpen never throws — a
  // failed tap must never fail creating the pool.
  await notifyPickemPoolOpen({
    id: pool.id,
    group_id: groupId,
    name,
    created_by: user.id,
  });

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}/pickem/${pool.id}`);
}

// Pick (or change) your winner for one game. Upsert, so re-tapping just
// moves your pick. Rejected after the pool locks or that game kicks off.
export async function savePickemPick(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  await assertPoolAccess(supabase, pool.group_id, poolId, user.id);
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }

  const gameId = String(formData.get("game_id") ?? "");
  const picked = String(formData.get("picked_team") ?? "").trim().toUpperCase();
  if (!gameId || !picked) throw new UserError("Pick a team.");

  const { data: link } = await supabase
    .from("pickem_pool_games")
    .select("game_id")
    .eq("pool_id", poolId)
    .eq("game_id", gameId)
    .maybeSingle();
  if (!link) throw new UserError("That game isn't in this pool.");

  const { data: game } = await supabase
    .from("games")
    .select("home_team, away_team, starts_at")
    .eq("id", gameId)
    .single();
  if (!game) throw new UserError("Game not found.");
  if (new Date(game.starts_at).getTime() <= Date.now()) {
    throw new UserError("That game already kicked off.");
  }
  const teams = [game.home_team, game.away_team].map((t) => String(t ?? "").toUpperCase());
  if (!teams.includes(picked)) throw new UserError("Pick one of the two teams.");

  const { error } = await supabase.from("pickem_picks").upsert(
    {
      pool_id: poolId,
      user_id: user.id,
      game_id: gameId,
      picked_team: picked,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "pool_id,user_id,game_id" }
  );
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
}

// Confidence pick (or change) for one game: same locks as a standard
// pick, plus the rank rules. Ranks 5 down to 1, each used once per
// player; a player holds at most CONFIDENCE_PICK_COUNT picks. The rank
// comes from the form when the player taps one; when they just tap a
// team, the server assigns the highest free rank (5 first), so a pick
// is never left unranked. Re-tapping the same game with a new rank
// moves it; re-tapping a team keeps the game's rank.
export async function saveConfidencePick(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  await assertPoolAccess(supabase, pool.group_id, poolId, user.id);
  if (pool.variant !== "confidence") {
    throw new UserError("That pool doesn't rank picks.");
  }
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }

  const gameId = String(formData.get("game_id") ?? "");
  const picked = String(formData.get("picked_team") ?? "").trim().toUpperCase();
  if (!gameId || !picked) throw new UserError("Pick a team.");

  const { data: link } = await supabase
    .from("pickem_pool_games")
    .select("game_id")
    .eq("pool_id", poolId)
    .eq("game_id", gameId)
    .maybeSingle();
  if (!link) throw new UserError("That game isn't in this pool.");

  const { data: game } = await supabase
    .from("games")
    .select("home_team, away_team, starts_at")
    .eq("id", gameId)
    .single();
  if (!game) throw new UserError("Game not found.");
  if (new Date(game.starts_at).getTime() <= Date.now()) {
    throw new UserError("That game already kicked off.");
  }
  const teams = [game.home_team, game.away_team].map((t) => String(t ?? "").toUpperCase());
  if (!teams.includes(picked)) throw new UserError("Pick one of the two teams.");

  const { data: mine } = await supabase
    .from("pickem_picks")
    .select("game_id, confidence")
    .eq("pool_id", poolId)
    .eq("user_id", user.id);
  const myPicks = (mine ?? []) as any[];
  const existing = myPicks.find((p) => p.game_id === gameId);
  const usedRanks = new Set(
    myPicks
      .filter((p) => p.game_id !== gameId)
      .map((p) => Number(p.confidence))
      .filter((n) => Number.isFinite(n))
  );
  if (!existing && myPicks.length >= CONFIDENCE_PICK_COUNT) {
    throw new UserError(`Top 5 means 5 picks — drop one to change your card.`);
  }

  const wanted = Number(String(formData.get("confidence") ?? ""));
  let rank: number;
  if (Number.isFinite(wanted) && wanted >= 1 && wanted <= CONFIDENCE_PICK_COUNT) {
    if (usedRanks.has(wanted)) {
      throw new UserError(`You already used ${wanted} on another game.`);
    }
    rank = wanted;
  } else if (existing && Number.isFinite(Number(existing.confidence))) {
    rank = Number(existing.confidence);
  } else {
    // Highest free rank: first pick lands on 5, then 4, and so on.
    rank = CONFIDENCE_PICK_COUNT;
    while (rank > 1 && usedRanks.has(rank)) rank--;
    if (usedRanks.has(rank)) throw new UserError(`You've used all ${CONFIDENCE_PICK_COUNT} ranks.`);
  }

  const { error } = await supabase.from("pickem_picks").upsert(
    {
      pool_id: poolId,
      user_id: user.id,
      game_id: gameId,
      picked_team: picked,
      confidence: rank,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "pool_id,user_id,game_id" }
  );
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
}

// Drop one of your picks — confidence pools only in the UI, so a player
// with a full 5-pick card can swap a game out. Same locks as picking:
// pool lock or that game's kickoff ends it.
export async function clearPickemPick(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  await assertPoolAccess(supabase, pool.group_id, poolId, user.id);
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }

  const gameId = String(formData.get("game_id") ?? "");
  if (!gameId) throw new UserError("Pick a game to clear.");

  const { data: game } = await supabase
    .from("games")
    .select("starts_at")
    .eq("id", gameId)
    .single();
  if (game && new Date(game.starts_at).getTime() <= Date.now()) {
    throw new UserError("That game already kicked off.");
  }

  const { error } = await supabase
    .from("pickem_picks")
    .delete()
    .eq("pool_id", poolId)
    .eq("user_id", user.id)
    .eq("game_id", gameId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
}

// The commish taps once when every game is final: the leaderboard topper
// gets 10 pts + 1 win on the group's lifetime board, same as a roster pool
// win. One-shot — winner_user_id set means it's done.
// Award the pick'em pool: everyone tied at the top score is crowned a
// co-winner, 10 pts + 1 win each on the group's lifetime board. No
// earliest-pick tiebreak. One-shot — any row in pickem_pool_winners means
// it's done. The legacy winner_user_id/winner_points columns stay written
// (first co-winner) so older reads keep working.
export async function awardPickemWinner(poolId: string) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish awards the winner.");
  if (new Date(pool.lock_at).getTime() > Date.now()) throw new UserError("The pool isn't locked yet.");

  const { data: links } = await supabase
    .from("pickem_pool_games")
    .select("game_id")
    .eq("pool_id", poolId);
  const gameIds = ((links ?? []) as any[]).map((l) => l.game_id);
  const { data: games } = gameIds.length
    ? await supabase.from("games").select("status").in("id", gameIds)
    : { data: [] };
  if (!games || (games as any[]).length === 0 || (games as any[]).some((g: any) => g.status !== "final")) {
    throw new UserError("Wait until every game is final.");
  }

  const { computePickemLeaderboard } = await import("./pickem-scoring");
  const board = await computePickemLeaderboard(supabase, poolId);
  if (!board.length) throw new UserError("No picks to award.");

  const { data: already } = await supabase
    .from("pickem_pool_winners")
    .select("user_id")
    .eq("pool_id", poolId);
  if ((already ?? []).length > 0 || pool.winner_user_id)
    throw new UserError("This pool already has a winner.");

  const topScore = board[0].points;
  const coWinners = board.filter((r) => r.points === topScore);

  // Points are written with the service client: players' own database
  // access can't touch winner rows (migration 035).
  const service = createServiceClient();
  const { error: werr } = await service
    .from("pickem_pool_winners")
    .insert(coWinners.map((r) => ({ pool_id: poolId, user_id: r.user_id, points: 10 })));
  if (werr) throw dbError(werr);

  const { error } = await service
    .from("pickem_pools")
    .update({ winner_user_id: coWinners[0].user_id, winner_points: 10 })
    .eq("id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
  revalidatePath(`/groups/${pool.group_id}`);
}

// The commish can scratch a pool instead of crowning a winner — for ties
// nobody wants to win on a technicality, botched lines, etc. Settles the
// pool with no winner, no points, and no lifetime-board win. One-shot,
// same as awarding.
export async function scratchPickemPool(poolId: string) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish scratches the pool.");
  if (new Date(pool.lock_at).getTime() > Date.now()) throw new UserError("The pool isn't locked yet.");
  if (pool.winner_user_id) throw new UserError("This pool already has a winner.");
  if (pool.scratched) throw new UserError("This pool is already scratched.");

  const { data: links } = await supabase
    .from("pickem_pool_games")
    .select("game_id")
    .eq("pool_id", poolId);
  const gameIds = ((links ?? []) as any[]).map((l) => l.game_id);
  const { data: games } = gameIds.length
    ? await supabase.from("games").select("status").in("id", gameIds)
    : { data: [] };
  if (!games || (games as any[]).length === 0 || (games as any[]).some((g: any) => g.status !== "final")) {
    throw new UserError("Wait until every game is final.");
  }

  const { error } = await supabase
    .from("pickem_pools")
    .update({ scratched: true })
    .eq("id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
  revalidatePath(`/groups/${pool.group_id}`);
}

// ------------------------------------------------- over/under props
// The commish sets the prop lines any time before lock. Replace-on-save —
// simplest semantics, so set them before anyone picks (saving wipes the
// old lines, and their picks go with them via cascade).
export async function setPickemLines(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish sets the lines.");
  if (pool.variant !== "over_under") throw new UserError("This pool isn't over/under.");
  if (new Date(pool.lock_at).getTime() <= Date.now()) throw new UserError("Picks are locked.");

  let parsed: any[];
  try {
    parsed = JSON.parse(String(formData.get("lines") ?? "[]"));
    if (!Array.isArray(parsed)) throw new UserError("bad shape");
  } catch {
    throw new UserError("Those lines didn't parse.");
  }

  const { VALID_PROP_KEYS } = await import("./prop-stats");
  const clean: any[] = [];
  for (const l of parsed) {
    const player_name = String(l?.player_name ?? "").trim();
    const team = String(l?.team ?? "").trim().toUpperCase();
    const stat_key = String(l?.stat_key ?? "").trim();
    const line = Number(l?.line);
    if (!player_name || !stat_key || !Number.isFinite(line)) continue; // skip blank rows
    if (!VALID_PROP_KEYS.has(stat_key)) throw new UserError(`"${stat_key}" isn't a settable stat.`);
    clean.push({ pool_id: poolId, player_name, team, stat_key, line });
  }
  if (clean.length === 0) throw new UserError("Add at least one line.");

  const { error: dErr } = await supabase.from("pickem_lines").delete().eq("pool_id", poolId);
  if (dErr) throw dbError(dErr);
  const { error: iErr } = await supabase.from("pickem_lines").insert(clean);
  if (iErr) throw dbError(iErr);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
}

// ------------------------------------------------- recent prop players
// Distinct players with stat lines in the pool's teams' recent finals —
// real participants, not the 40-man roster. Feeds the lines editor's
// player picker. Empty array when there are no recent finals (the editor
// then behaves as a plain text field). Read-only.
export async function getRecentPropPlayers(
  poolId: string
): Promise<{ player_name: string; team: string }[]> {
  const { supabase } = await getUser();
  const { pool } = await loadPickemPool(poolId);

  const { data: links } = await supabase
    .from("pickem_pool_games")
    .select("game_id")
    .eq("pool_id", poolId);
  const gameIds = ((links ?? []) as any[]).map((l) => l.game_id);
  if (gameIds.length === 0) return [];

  const { data: slateGames } = await supabase
    .from("games")
    .select("home_team, away_team, sport")
    .in("id", gameIds);
  const teams = [
    ...new Set(
      ((slateGames ?? []) as any[])
        .flatMap((g) => [g.home_team, g.away_team])
        .map((t) => String(t ?? "").toUpperCase())
        .filter((t) => /^[A-Z0-9]{2,4}$/.test(t))
    ),
  ];
  if (teams.length === 0) return [];
  // Team abbreviations collide across sports (TB, CLE, KC...) — scope the
  // recent-finals lookup to the pool's own sport(s) or NFL players show up
  // in an MLB pool and vice versa.
  const sports = [
    ...new Set(
      ((slateGames ?? []) as any[])
        .map((g) => String(g.sport ?? "").toUpperCase())
        .filter(Boolean)
    ),
  ];

  const cutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const teamFilter = teams
    .map((t) => `home_team.eq.${t},away_team.eq.${t}`)
    .join(",");
  let recentQuery = supabase
    .from("games")
    .select("id")
    .eq("status", "final")
    .gte("starts_at", cutoff)
    .or(teamFilter);
  if (sports.length > 0) recentQuery = recentQuery.in("sport", sports);
  const { data: recentGames } = await recentQuery;
  const recentIds = ((recentGames ?? []) as any[]).map((g) => g.id);
  if (recentIds.length === 0) return [];

  const { data: lines } = await supabase
    .from("game_stat_lines")
    .select("player_name, team")
    .in("game_id", recentIds);
  const seen = new Map<string, { player_name: string; team: string }>();
  for (const l of (lines ?? []) as any[]) {
    const key = `${l.player_name}||${l.team}`;
    if (!seen.has(key))
      seen.set(key, { player_name: l.player_name, team: l.team ?? "" });
  }
  return [...seen.values()].sort((a, b) =>
    a.player_name.localeCompare(b.player_name)
  );
}

export interface CopyableLinePool {
  pool_id: string;
  pool_name: string;
  lines: { player_name: string; team: string; stat_key: string; line: string }[];
}

// Other over/under pools this commish created that already have lines,
// newest first — offered as copy sources so a new pool's line editor
// doesn't start blank. Copying only prefills the editor; the commish still
// reviews and hits Save lines (which replaces all lines, as before).
export async function getCopyableLinePools(
  currentPoolId: string
): Promise<CopyableLinePool[]> {
  const { supabase, user } = await getUser();
  const { data: pools } = await supabase
    .from("pickem_pools")
    .select("id, name")
    .eq("created_by", user.id)
    .eq("variant", "over_under")
    .neq("id", currentPoolId)
    .order("created_at", { ascending: false })
    .limit(10);
  const list = (pools ?? []) as any[];
  if (list.length === 0) return [];

  const { data: lines } = await supabase
    .from("pickem_lines")
    .select("pool_id, player_name, team, stat_key, line")
    .in(
      "pool_id",
      list.map((p) => p.id)
    )
    .order("created_at", { ascending: true });

  const byPool = new Map<string, CopyableLinePool["lines"]>();
  for (const l of (lines ?? []) as any[]) {
    if (!byPool.has(l.pool_id)) byPool.set(l.pool_id, []);
    byPool.get(l.pool_id)!.push({
      player_name: l.player_name,
      team: l.team ?? "",
      stat_key: l.stat_key,
      line: String(l.line),
    });
  }
  return list
    .filter((p) => (byPool.get(p.id) ?? []).length > 0)
    .map((p) => ({
      pool_id: p.id,
      pool_name: p.name,
      lines: byPool.get(p.id)!,
    }));
}

// Pick over or under on one prop. Upsert — re-tapping flips your side.
// Rejected after the pool locks.
export async function savePropPick(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPickemPool(poolId);
  await assertPoolAccess(supabase, pool.group_id, poolId, user.id);
  if (pool.variant !== "over_under") throw new UserError("This pool isn't over/under.");
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }

  const lineId = String(formData.get("line_id") ?? "");
  const side = String(formData.get("side") ?? "");
  if (!lineId || (side !== "over" && side !== "under")) throw new UserError("Pick over or under.");

  const { data: line } = await supabase
    .from("pickem_lines")
    .select("id")
    .eq("pool_id", poolId)
    .eq("id", lineId)
    .maybeSingle();
  if (!line) throw new UserError("That prop isn't in this pool.");

  const { error } = await supabase.from("pickem_prop_picks").upsert(
    {
      pool_id: poolId,
      line_id: lineId,
      user_id: user.id,
      side,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "pool_id,user_id,line_id" }
  );
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pickem/${poolId}`);
}
