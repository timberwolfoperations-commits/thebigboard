// Tuning knobs for the settlement lifecycle.
import { UserError } from "./user-error";

export const GRACE_DAYS = 3; // days past settle date before the deadbeat board
export const AUTO_SETTLE_DAYS = 7; // days past settle date before an undisputed proposal auto-settles

// Per-game pick cap for roster pools whose players carry a game slot.
// A pool with at least as many games as roster spots caps at one pick
// per game; a pool with fewer games than picks (e.g. a revised pool with
// 4 games and 5 picks) lets one game double up, so the cap is the
// smallest number that still fits the roster across the games.
// Server (submitEntry) and the picker both use this — they must never
// disagree. Legacy pools (no game slots) skip the check entirely, so a
// zero game count just yields the 1 default here.
export function maxPicksPerGame(rosterSize: number, distinctGameCount: number): number {
  if (distinctGameCount <= 0) return 1;
  return Math.max(1, Math.ceil(rosterSize / distinctGameCount));
}

// Standard roster-pool rules, pre-filled in the form so the commish tweaks
// instead of retyping. Parameterized so it matches the pool's setup.
export function defaultPoolRules(rosterSize: number, budget: number): string {
  return `Pick ${rosterSize} player${rosterSize === 1 ? "" : "s"} under the $${budget} cap.

Scoring — hitters: H=1, HR=4, +1 run, +1 RBI, +2 SB, +1 BB. Pitchers: 1 per K, +5 win, +4 save.

Most points wins. Tiebreak: combined total bases, then split.`;
}

// Standard scoring formula, pre-filled so the commish tweaks instead of
// retyping. Lines of "STAT, points per unit". A PTS line (weight 1) is the
// escape hatch for entering points directly.
export function defaultScoringFormula(): string {
  return `K, 1
R, 1
W, 5
H, 1
BB, 1
HR, 4
SB, 2
SV, 4
RBI, 1`;
}

export type ScoringFormula = Record<string, number>;

// Pool-type presets for the new-pool form: picking one pre-fills the rules,
// scoring formula, cap, and roster size. Everything stays editable after.
// No sport identifier is stored on the pool — the formula is the source of
// truth, per the two-pool-type architecture (roster pools stay generic).
export interface PoolPreset {
  label: string;
  rosterSize: number;
  budget: number;
  rules: string;
  formula: string;
}

export const POOL_PRESETS: Record<string, PoolPreset> = {
  mlb: {
    label: "MLB Showdown",
    rosterSize: 3,
    budget: 30,
    rules: defaultPoolRules(3, 30),
    formula: defaultScoringFormula(),
  },
  nfl: {
    label: "NFL Sunday",
    rosterSize: 5,
    budget: 40,
    rules: `Pick 5 players under the $40 cap. One Sunday slate only.

Scoring: 0.04 per pass yard, 4 per pass TD, -2 per INT, 0.1 per rush yard, 6 per rush TD, 0.5 per reception, 0.1 per receiving yard, 6 per receiving TD, -2 per fumble lost.

Most points wins. Tiebreak: most total TDs, then split.`,
    formula: `pass_yd, 0.04
pass_td, 4
int, -2
rush_yd, 0.1
rush_td, 6
rec, 0.5
rec_yd, 0.1
rec_td, 6
fum_lost, -2`,
  },
};

// Lines of "STAT, points per unit" — same paste pattern as the player list.
// Weights can be negative (INTs, fumbles lost).
export function parseScoringFormula(raw: string): ScoringFormula {
  const formula: ScoringFormula = {};
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(",").map((s) => s.trim());
    if (parts.length < 2) throw new UserError(`Can't parse formula line: "${line}" — use STAT, points.`);
    const key = parts[0].toUpperCase();
    const val = parseFloat(parts[1]);
    if (!key || !Number.isFinite(val)) throw new UserError(`Can't parse formula line: "${line}".`);
    if (formula[key] !== undefined) throw new UserError(`Duplicate stat in formula: ${key}.`);
    formula[key] = val;
  }
  if (Object.keys(formula).length === 0) throw new UserError("The scoring formula needs at least one stat.");
  return formula;
}

export function calcPoints(stats: Record<string, number>, formula: ScoringFormula): number {
  let total = 0;
  for (const [k, v] of Object.entries(stats)) {
    total += (formula[k.toUpperCase()] ?? 0) * v;
  }
  return Math.round(total * 100) / 100;
}
