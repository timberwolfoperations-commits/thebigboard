// When may a pool settle itself? Pure rules, no database, so they're tested
// directly (scripts/auto-award-tests.ts).
//
// "wait" = not over yet, look again on the next sweep.
// "hold" = over, but something looks off; a person should decide. The pool
//          page shows the commish the reason next to the Award button.

// Box scores keep moving for a while after the whistle. Counting from the
// last kickoff, not the final whistle, because that's the time we store.
export const SETTLE_HOURS = 5;
// Past this the sweep stops looking, so a held pool isn't rescored forever.
const GIVE_UP_DAYS = 14;

export interface SettleGame {
  status: string;
  starts_at: string | null;
  home_score: number | null;
  away_score: number | null;
}

export type Verdict = { state: "award" } | { state: "wait" } | { state: "hold"; reason: string };

export function settleVerdict(input: {
  games: SettleGame[];
  now: Date;
  entries: number;
  topPoints: number;
  // Players somebody is counting on who have no stats at all: hurt, or a
  // name that doesn't match the feed. Only a person can tell which.
  missingStats: string[];
}): Verdict {
  const { games, now } = input;
  if (games.length === 0 || games.some((g) => g.status !== "final")) return { state: "wait" };
  const kickoffs = games.map((g) => (g.starts_at ? new Date(g.starts_at).getTime() : NaN));
  if (kickoffs.some((t) => !Number.isFinite(t))) return { state: "wait" };
  const last = Math.max(...kickoffs);
  if (now.getTime() < last + SETTLE_HOURS * 3_600_000) return { state: "wait" };
  if (now.getTime() > last + GIVE_UP_DAYS * 86_400_000) return { state: "wait" };

  // The feed also calls postponed and cancelled games "final", at 0-0.
  if (games.some((g) => g.home_score == null || g.away_score == null || g.home_score + g.away_score === 0)) {
    return { state: "hold", reason: "One of the games has no score. It may have been postponed." };
  }
  if (input.entries === 0) return { state: "hold", reason: "Nobody entered." };
  if (input.missingStats.length > 0) {
    const shown = input.missingStats.slice(0, 3).join(", ");
    const more = input.missingStats.length - 3;
    return {
      state: "hold",
      reason: `No stats for ${shown}${more > 0 ? ` and ${more} more` : ""}. Check whether they played before you award it.`,
    };
  }
  if (input.topPoints <= 0) return { state: "hold", reason: "Nobody scored a point." };
  return { state: "award" };
}
