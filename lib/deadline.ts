import { createServiceClient } from "./supabase/service";

// When does somebody actually have to act? A pool stays open until its lock,
// but every game locks at its own kickoff, so in a pool that runs Sunday to
// Monday the date that matters is Sunday's first kickoff.
// Pure part tested in scripts/deadline-tests.ts.

export interface Deadline {
  at: string;
  kind: "first" | "next" | "pool"; // the first game, the next one, or the whole pool
}

export function poolDeadline(lockAt: string, kickoffs: (string | null)[], now: number): Deadline {
  const lock = new Date(lockAt).getTime();
  const times = kickoffs.filter((k): k is string => Boolean(k)).map((k) => new Date(k).getTime());
  const next = Math.min(...times.filter((t) => t > now));
  if (!Number.isFinite(next) || next >= lock) return { at: lockAt, kind: "pool" };
  return { at: new Date(next).toISOString(), kind: times.some((t) => t <= now) ? "next" : "first" };
}

// "The Weekly locks", "First game locks", "Next game locks".
export const deadlineVerb = (kind: Deadline["kind"]) =>
  kind === "first" ? "First game locks" : kind === "next" ? "Next game locks" : "Locks";

// Kickoff times only, for a list of open pools. Service client because
// somebody who hasn't joined an open pool can't read its games yet, and when
// it starts is the thing they need to know.
export async function loadDeadlines(
  pools: { id: string; lock_at: string }[],
  now: number
): Promise<Map<string, Deadline>> {
  const out = new Map<string, Deadline>();
  if (pools.length === 0) return out;
  const { data } = await createServiceClient()
    .from("pickem_pool_games")
    .select("pool_id, games(starts_at)")
    .in("pool_id", pools.map((p) => p.id));
  const byPool = new Map<string, (string | null)[]>();
  for (const l of (data ?? []) as any[]) {
    byPool.set(l.pool_id, [...(byPool.get(l.pool_id) ?? []), l.games?.starts_at ?? null]);
  }
  for (const p of pools) out.set(p.id, poolDeadline(p.lock_at, byPool.get(p.id) ?? [], now));
  return out;
}

// How many people have made a pick. A head count only, never who or what,
// so it's fine to show before anyone joins.
export async function loadEntrantCounts(poolIds: string[]): Promise<Map<string, number>> {
  const people = new Map<string, Set<string>>();
  if (poolIds.length === 0) return new Map();
  const db = createServiceClient();
  // The API hands back 1,000 rows at a time.
  for (let from = 0; ; from += 1000) {
    const { data } = await db
      .from("pickem_picks")
      .select("pool_id, user_id")
      .in("pool_id", poolIds)
      .order("id")
      .range(from, from + 999);
    for (const r of (data ?? []) as any[]) {
      if (!people.has(r.pool_id)) people.set(r.pool_id, new Set());
      people.get(r.pool_id)!.add(r.user_id);
    }
    if ((data ?? []).length < 1000) break;
  }
  return new Map([...people].map(([id, who]) => [id, who.size]));
}

export const inSoFar = (n: number) => (n === 0 ? "Nobody in yet" : `${n} in so far`);
