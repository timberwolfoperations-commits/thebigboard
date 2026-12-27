// The rules of The Weekly, with no database in sight
// (tests: scripts/weekly-tests.ts).

export interface WeeklyGame {
  id: string;
  starts_at: string | null;
  week: number | null;
  season: number | null;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const MIN_GAMES = 2;

// The next football week: every game not yet kicked off that belongs to the
// same week as the soonest one. Empty when nothing is close enough.
export function weeklySlate<T extends WeeklyGame>(games: T[], now: Date): T[] {
  const t = (g: T) => new Date(g.starts_at as string).getTime();
  const upcoming = games
    .filter((g) => g.starts_at && t(g) > now.getTime() && t(g) < now.getTime() + 8 * DAY)
    .sort((a, b) => t(a) - t(b));
  const first = upcoming[0];
  if (!first) return [];
  return upcoming.filter((g) => g.week === first.week && g.season === first.season);
}

// Open next week's game the morning after this one ends. After six weeks
// with no football it's a new season, and starting that is a person's call.
export function readyForNext(lastKickoff: Date, now: Date): boolean {
  const since = now.getTime() - lastKickoff.getTime();
  return since >= 12 * HOUR && since <= 45 * DAY;
}

const SUFFIX = /,\s*(Week \d+|Playoffs.*)$/i;

export function weeklyName(input: {
  previous: { name: string; week: number | null } | null;
  week: number | null;
  firstKickoff: Date;
}): string {
  const { previous, week, firstKickoff } = input;
  const base = previous?.name.replace(SUFFIX, "").trim() || "The Weekly";
  // The league restarts its week count for the playoffs.
  const playoffs =
    previous != null &&
    (/,\s*Playoffs/i.test(previous.name) || (previous.week != null && week != null && week < previous.week));
  if (playoffs) {
    const day = firstKickoff.toLocaleDateString("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
    });
    return `${base}, Playoffs ${day}`;
  }
  return week != null ? `${base}, Week ${week}` : base;
}

// The best score in each chat. A chat needs at least two people in, or
// "winning" it would mean nothing.
export function chatWinners(
  board: { user_id: string; points: number }[],
  memberships: { group_id: string; user_id: string }[]
): { group_id: string; user_id: string }[] {
  const points = new Map(board.map((r) => [r.user_id, r.points]));
  const byGroup = new Map<string, string[]>();
  for (const m of memberships) {
    if (!points.has(m.user_id)) continue;
    byGroup.set(m.group_id, [...(byGroup.get(m.group_id) ?? []), m.user_id]);
  }
  const out: { group_id: string; user_id: string }[] = [];
  for (const [group_id, users] of byGroup) {
    if (users.length < 2) continue;
    const top = Math.max(...users.map((u) => points.get(u)!));
    if (top <= 0) continue;
    for (const user_id of users) if (points.get(user_id) === top) out.push({ group_id, user_id });
  }
  return out;
}

// Which of my picks elsewhere can fill this pool in? Best source first:
// The Weekly, then whichever covers the most games.
export interface PickSource {
  poolId: string;
  name: string;
  isWeekly: boolean;
  gameIds: string[];
}
export function bestSource(sources: PickSource[], fillable: ReadonlySet<string>): (PickSource & { count: number }) | null {
  const ranked = sources
    .map((s) => ({ ...s, count: s.gameIds.filter((id) => fillable.has(id)).length }))
    .filter((s) => s.count > 0)
    .sort((a, b) => Number(b.isWeekly) - Number(a.isWeekly) || b.count - a.count || a.name.localeCompare(b.name));
  return ranked[0] ?? null;
}

// The hook on a shared link: "Free pool, $10 prize". Null for ordinary pools.
export function weeklyOffer(pool: { is_weekly?: boolean | null; description?: string | null }): string | null {
  if (!pool.is_weekly) return null;
  return `Free pool, ${String(pool.description ?? "").trim() || "open to anyone"}`;
}
