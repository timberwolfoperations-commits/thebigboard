import { UserError, dbError } from "./user-error";
import { settleVerdict, type SettleGame, type Verdict } from "./auto-award-logic";
import { computePickemLeaderboard } from "./pickem-scoring";
import { computeEntryScores } from "./pool-scoring";
import { chatWinners } from "./weekly-logic";

// Crowning a winner, in one place: the Award button and the sweep both land
// here, so they can't disagree about who won. Always pass the service client.

export type PoolKind = "pickem" | "roster";
const TABLE = { pickem: "pickem_pools", roster: "pools" } as const;
const POINTS = 10;

// Claim the pool first, and only if nobody has: a tap on Award and a sweep
// in the same second can't both pay out.
export async function crown(service: any, kind: PoolKind, poolId: string, userIds: string[]): Promise<void> {
  let claim = service
    .from(TABLE[kind])
    .update({ winner_user_id: userIds[0], winner_points: POINTS })
    .eq("id", poolId)
    .is("winner_user_id", null);
  if (kind === "pickem") claim = claim.eq("scratched", false);
  const { data, error } = await claim.select("id");
  if (error) throw dbError(error);
  if (!data || data.length === 0) throw new UserError("This pool is already settled.");

  if (kind === "pickem") {
    const { error: werr } = await service
      .from("pickem_pool_winners")
      .upsert(
        userIds.map((user_id) => ({ pool_id: poolId, user_id, points: POINTS })),
        { onConflict: "pool_id,user_id" }
      );
    const cerr = werr ?? (await crownChats(service, poolId));
    if (cerr) {
      // Don't leave a pool half crowned.
      await service.from("pickem_pool_winners").delete().eq("pool_id", poolId);
      await service.from(TABLE[kind]).update({ winner_user_id: null }).eq("id", poolId);
      throw dbError(cerr);
    }
  }
}

// The Weekly: the best score inside each chat takes the points there.
// Returns an error to roll back on, or null.
async function crownChats(service: any, poolId: string): Promise<{ message: string; code?: string } | null> {
  const { data: weekly } = await service
    .from("pickem_pools")
    .select("id")
    .eq("id", poolId)
    .eq("is_weekly", true)
    .maybeSingle();
  if (!weekly) return null;
  const board = await computePickemLeaderboard(service, poolId);
  const { data: members, error } = await service
    .from("group_members")
    .select("group_id, user_id")
    .in("user_id", board.map((r) => r.user_id));
  if (error) return error;
  const rows = chatWinners(board, (members ?? []) as any[]).map((w) => ({ ...w, pool_id: poolId, points: POINTS }));
  if (rows.length === 0) return null;
  const { error: werr } = await service
    .from("pickem_chat_winners")
    .upsert(rows, { onConflict: "pool_id,group_id,user_id" });
  return werr ?? null;
}

// Where a pool stands: who'd win, and whether it may settle itself.
export async function assess(
  db: any,
  kind: PoolKind,
  poolId: string,
  now: Date
): Promise<{ verdict: Verdict; winners: string[] }> {
  if (kind === "roster") {
    const { entries, linkedGames, unmatched } = await computeEntryScores(db, poolId);
    const missing = new Set(unmatched);
    const missingStats = [...new Set(entries.flatMap((e) => e.picks.map((p) => p.name)))].filter((n) => missing.has(n));
    return {
      // Same tie rule as always for rosters: the earlier entry wins.
      winners: entries.slice(0, 1).map((e) => e.userId),
      verdict: settleVerdict({
        games: linkedGames as SettleGame[],
        now,
        entries: entries.length,
        topPoints: entries[0]?.total ?? 0,
        missingStats,
      }),
    };
  }

  const [{ data: links }, { data: pool }] = await Promise.all([
    db
      .from("pickem_pool_games")
      .select("game_id, games(status, starts_at, home_score, away_score)")
      .eq("pool_id", poolId),
    db.from("pickem_pools").select("variant").eq("id", poolId).single(),
  ]);
  const rows = (links ?? []) as any[];
  const board = await computePickemLeaderboard(db, poolId);
  const missingStats =
    pool?.variant === "over_under" ? await linesWithoutStats(db, poolId, rows.map((r) => r.game_id)) : [];
  return {
    winners: board.filter((r) => r.points === board[0].points).map((r) => r.user_id),
    verdict: settleVerdict({
      games: rows.map((r) => r.games).filter(Boolean) as SettleGame[],
      now,
      entries: board.length,
      topPoints: board[0]?.points ?? 0,
      missingStats,
    }),
  };
}

async function linesWithoutStats(db: any, poolId: string, gameIds: string[]): Promise<string[]> {
  const [{ data: lines }, { data: stats }] = await Promise.all([
    db.from("pickem_lines").select("player_name, team").eq("pool_id", poolId),
    db.from("game_stat_lines").select("player_name, team").in("game_id", gameIds),
  ]);
  const key = (r: any) => `${String(r.player_name).trim()}|${String(r.team ?? "").trim()}`.toUpperCase();
  const have = new Set(((stats ?? []) as any[]).map(key));
  return [...new Set(((lines ?? []) as any[]).filter((l) => !have.has(key(l))).map((l) => l.player_name as string))];
}

export interface AutoAwardStats {
  awarded: number;
  held: number;
}

// One pass over every locked, unsettled pool. Before migration 036 the
// auto_award column doesn't exist, the read fails, and nothing happens.
export async function sweepAutoAwards(service: any, now: Date): Promise<AutoAwardStats> {
  const stats: AutoAwardStats = { awarded: 0, held: 0 };
  for (const kind of ["pickem", "roster"] as const) {
    let query = service
      .from(TABLE[kind])
      .select("id")
      .eq("auto_award", true)
      .is("winner_user_id", null)
      .lte("lock_at", now.toISOString());
    if (kind === "pickem") query = query.eq("scratched", false);
    const { data, error } = await query;
    if (error) continue;
    for (const { id } of (data ?? []) as { id: string }[]) {
      try {
        const { verdict, winners } = await assess(service, kind, id, now);
        if (verdict.state === "award" && winners.length > 0) {
          await crown(service, kind, id, winners);
          stats.awarded++;
        } else if (verdict.state === "hold") {
          stats.held++;
        }
      } catch {
        // One bad pool never stops the rest.
      }
    }
  }
  return stats;
}
