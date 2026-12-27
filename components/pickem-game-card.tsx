"use client";

import { useOptimistic, useState, type CSSProperties } from "react";
import { crowdLine, teamLook, teamNames, type SidePicks } from "@/lib/pick-look";

// One game as a face-off: two pale sides wearing their team stripes. Your
// pick fills with that team's colour and takes over; colour always means
// "picked". The tap shows instantly (useOptimistic) while the save happens
// behind it. After kickoff the sides go dead and carry the score, and
// everyone's picks come out.
//
// Confidence mode (Top 5 pools): the same two buttons pick a team, and
// the card grows a 5-to-1 rank row under them. Tapping a team assigns
// the highest free rank automatically (5 first); tapping a rank moves
// it. Ranks used on your other games are dead. A picked card also gets
// a small remove button, so a full 5-pick card can swap a game out.
// The server re-checks all of it (rank uniqueness, the 5-pick cap) —
// the client just keeps the taps honest.

export interface PickemCardGame {
  id: string;
  label: string;
  home_team: string | null;
  away_team: string | null;
  starts_at: string | null;
  status: string;
  home_score: number | null;
  away_score: number | null;
  sport?: string | null;
}

function fmtKickoff(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// One side's number, from the HOME team's spread (negative = home
// favored): the home team wears the spread as-is, the away team wears
// its mirror — so each pick button carries its own line, sportsbook
// style. "+7" for a dog, "-3.5" for a favorite, "PK" for a pick'em.
export function teamLine(isHome: boolean, spread: number | null): string | null {
  if (spread == null || !Number.isFinite(spread)) return null;
  const n = isHome ? spread : -spread;
  if (n === 0) return "PK";
  return `${n > 0 ? "+" : "-"}${Math.abs(n)}`;
}

function Side({
  game,
  team,
  name,
  line,
  isHome,
  score,
  mine,
  picked,
  lost,
  rank,
  canPick,
  action,
}: {
  game: PickemCardGame;
  team: string;
  name: string;
  line: string | null;
  isHome: boolean;
  score: number | null; // null before kickoff
  mine: boolean;
  picked: boolean; // I've picked one side or the other
  lost: boolean;
  rank: number | null;
  canPick: boolean;
  action: (formData: FormData) => Promise<void>;
}) {
  const look = teamLook(game.sport, team, isHome);
  const big = score == null ? team : `${team} ${score}`;
  const faded = picked && !mine;
  // The faded side is narrow. If there's a line, that's the part to keep.
  const small = !line ? name : faded ? line : `${name} ${line}`;
  const size = (faded ? (score == null ? 20 : 17) : 28) * Math.min(1, 6.5 / big.length);
  return (
    <form
      action={action}
      className={`side ${isHome ? "side-home" : "side-away"} ${mine ? "side-mine" : faded ? "side-faded" : ""}`}
      style={{ "--fill": look.fill, "--stripe": look.stripe, "--ink": look.text } as CSSProperties}
    >
      <input type="hidden" name="game_id" value={game.id} />
      <input type="hidden" name="picked_team" value={team} />
      <button type="submit" disabled={!canPick} aria-pressed={mine}>
        <span className="min-w-0">
          <span className={`side-team ${lost ? "side-lost" : ""}`} style={{ "--size": `${size}px` } as CSSProperties}>
            {big}
          </span>
          <span className="side-name">{small}</span>
        </span>
        {rank != null && (
          <span className="side-rank">
            <span className="sr-only">ranked </span>
            {rank}
          </span>
        )}
      </button>
    </form>
  );
}

export default function PickemGameCard({
  game,
  myPick,
  canPick,
  reveal,
  winner,
  spread,
  action,
  confidenceMode,
  myRank,
  usedRanks,
  onRank,
  onClear,
}: {
  game: PickemCardGame;
  myPick: string | null;
  canPick: boolean;
  // Everyone's picks per team, shown once the game has kicked off or the
  // pool has locked (null = keep secret).
  reveal: SidePicks[] | null;
  // Who took the game once it's final (covered, in a spread pool). Null for
  // a tie or a push.
  winner?: string | null;
  // Frozen against-the-spread line (home team's number) for ATS pools;
  // null/omitted = straight-up pool, no line shown.
  spread?: number | null;
  action: (formData: FormData) => Promise<void>;
  // Confidence (Top 5) extras. myRank is this game's rank (null =
  // unpicked); usedRanks are the ranks on the player's OTHER games.
  confidenceMode?: boolean;
  myRank?: number | null;
  usedRanks?: number[];
  onRank?: (formData: FormData) => Promise<void>;
  onClear?: (formData: FormData) => Promise<void>;
}) {
  const [optimisticPick, setOptimisticPick] = useOptimistic<string | null, string>(
    myPick,
    (_current, next) => next
  );
  const [optimisticRank, setOptimisticRank] = useOptimistic<number | null, number | null>(
    myRank ?? null,
    (_current, next) => next
  );

  // Highlight the tapped team immediately; the server write runs behind it.
  // In confidence mode a fresh pick gets the highest free rank (5 first);
  // switching teams on a game that already has a rank keeps that rank,
  // exactly like the server does.
  async function pick(formData: FormData) {
    const team = String(formData.get("picked_team") ?? "");
    setOptimisticPick(team);
    if (confidenceMode && onRank) {
      if (optimisticRank == null) {
        const free = [5, 4, 3, 2, 1].find((r) => !(usedRanks ?? []).includes(r));
        if (free != null) setOptimisticRank(free);
      }
      await onRank(formData);
    } else {
      await action(formData);
    }
  }

  async function rank(formData: FormData) {
    const r = Number(formData.get("confidence") ?? "");
    if (Number.isFinite(r)) setOptimisticRank(r);
    if (onRank) await onRank(formData);
  }

  async function clear(formData: FormData) {
    setOptimisticPick("");
    setOptimisticRank(null);
    if (onClear) await onClear(formData);
  }

  const [showNames, setShowNames] = useState(false);

  const away = String(game.away_team ?? "").toUpperCase();
  const home = String(game.home_team ?? "").toUpperCase();
  const sel = (optimisticPick ?? "").toUpperCase();
  const [awayName, homeName] = teamNames(game.label, away, home);
  const rankSel = optimisticRank ?? null;
  const final = game.status === "final";
  const live = game.status === "in_progress";
  const right = final && sel !== "" && sel === (winner ?? "").toUpperCase();
  const wrong = final && sel !== "" && Boolean(winner) && !right;

  const status = !sel
    ? canPick
      ? "Tap a side"
      : "No pick"
    : right
      ? "You got it"
      : wrong
        ? "Missed it"
        : final
          ? `${spread != null ? "Push" : "Tie"}, no points`
          : `You have ${sel === home ? homeName : awayName}`;
  const crowd = reveal ? crowdLine(reveal) : null;

  const side = (isHome: boolean) => {
    const team = isHome ? home : away;
    const mine = sel !== "" && sel === team;
    return (
      <Side
        game={game}
        team={team}
        name={isHome ? homeName : awayName}
        line={teamLine(isHome, spread ?? null)}
        isHome={isHome}
        score={final || live ? ((isHome ? game.home_score : game.away_score) ?? 0) : null}
        mine={mine}
        picked={sel !== ""}
        lost={mine && wrong}
        rank={mine && confidenceMode ? rankSel : null}
        canPick={canPick}
        action={pick}
      />
    );
  };

  return (
    <div>
      <div className="flex h-[84px]">
        {side(false)}
        {side(true)}
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-sm text-slate-600">
        <span className="font-bold text-slate-900">
          {live && <span className="text-accent">Live </span>}
          {status}
        </span>
        {!final && !live && <span>{fmtKickoff(game.starts_at)} ET</span>}
        {crowd && (
          <button
            type="button"
            aria-expanded={showNames}
            onClick={() => setShowNames(!showNames)}
            className="-my-1 py-1 text-left underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
          >
            {crowd}
          </button>
        )}
      </div>
      {showNames && reveal && (
        <div className="mt-1 text-sm text-slate-600">
          {reveal.map((r) => (
            <p key={r.team}>
              <span className="font-bold text-slate-900">{r.team}</span> {r.names.join(", ")}
            </p>
          ))}
        </div>
      )}
      {confidenceMode && sel && canPick && (
        <div className="mt-1.5 flex items-center gap-1 min-[360px]:gap-1.5">
          <span className="mr-1 whitespace-nowrap text-sm text-slate-600">How sure?</span>
          {[5, 4, 3, 2, 1].map((r) => {
            const takenElsewhere = (usedRanks ?? []).includes(r) && rankSel !== r;
            return (
              <form key={r} action={rank}>
                <input type="hidden" name="game_id" value={game.id} />
                <input type="hidden" name="picked_team" value={sel} />
                <input type="hidden" name="confidence" value={r} />
                <button
                  type="submit"
                  disabled={takenElsewhere}
                  aria-pressed={rankSel === r}
                  className={`h-8 w-7 rounded-md min-[360px]:h-9 min-[360px]:w-9 text-sm font-bold transition ${
                    rankSel === r ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-900 hover:bg-slate-200"
                  } disabled:cursor-not-allowed disabled:opacity-35`}
                >
                  {r}
                </button>
              </form>
            );
          })}
          {onClear && (
            <form action={clear} className="ml-auto">
              <input type="hidden" name="game_id" value={game.id} />
              <button
                type="submit"
                className="px-1 py-1 text-sm font-semibold text-slate-600 underline-offset-4 hover:underline"
              >
                Remove
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
