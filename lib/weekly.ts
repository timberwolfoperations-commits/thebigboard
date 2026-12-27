import { dbError } from "./user-error";
import { CONFIDENCE_PICK_COUNT } from "./pickem-scoring";
import { notifyPickemPoolOpen } from "./pool-push";
import { MIN_GAMES, readyForNext, weeklyName, weeklySlate, type WeeklyGame } from "./weekly-logic";

// Opening a week of The Weekly. Always pass the service client: players
// can't create one (migration 037).

export interface WeeklySettings {
  group_id: string;
  created_by: string;
  variant: "standard" | "confidence";
  use_spread: boolean;
}

export async function openWeekly(
  service: any,
  settings: WeeklySettings,
  previous: { id: string; name: string; week: number | null } | null,
  now: Date
): Promise<string | null> {
  const { data: games } = await service
    .from("games")
    .select("id, starts_at, week, season, spread")
    .eq("sport", "NFL")
    .eq("status", "scheduled")
    .gt("starts_at", now.toISOString())
    .lt("starts_at", new Date(now.getTime() + 8 * 86_400_000).toISOString());
  const slate = weeklySlate((games ?? []) as (WeeklyGame & { spread: unknown })[], now);
  if (slate.length < MIN_GAMES) return null;

  // Late in the playoffs there aren't five games to rank.
  const variant =
    settings.variant === "confidence" && slate.length >= CONFIDENCE_PICK_COUNT ? "confidence" : "standard";
  const kickoffs = slate.map((g) => new Date(g.starts_at as string));
  const name = weeklyName({ previous, week: slate[0].week, firstKickoff: kickoffs[0] });

  const { data: pool, error } = await service
    .from("pickem_pools")
    .insert({
      group_id: settings.group_id,
      created_by: settings.created_by,
      name,
      description: "",
      variant,
      use_spread: settings.use_spread,
      season: slate[0].season,
      week: slate[0].week,
      // Each game locks at its own kickoff; the pool stays open until the
      // last one, so a latecomer can still play the rest of the week.
      lock_at: kickoffs[kickoffs.length - 1].toISOString(),
      is_public: true,
      is_weekly: true,
      weekly_repeats: true,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return null; // another sweep just opened it
    throw dbError(error);
  }

  const { error: linkError } = await service.from("pickem_pool_games").insert(
    slate.map((g) => {
      const n = g.spread == null ? NaN : Number(g.spread);
      return { pool_id: pool.id, game_id: g.id, spread: settings.use_spread && Number.isFinite(n) ? n : null };
    })
  );
  if (linkError) {
    await service.from("pickem_pools").delete().eq("id", pool.id);
    throw dbError(linkError);
  }

  // Whoever played last time is already in this time.
  if (previous) {
    const { data: guests } = await service
      .from("pool_guests")
      .select("user_id")
      .eq("pool_type", "pickem")
      .eq("pool_id", previous.id);
    const rows = ((guests ?? []) as any[]).map((g) => ({ pool_type: "pickem", pool_id: pool.id, user_id: g.user_id }));
    if (rows.length > 0) await service.from("pool_guests").insert(rows);
  }

  await notifyPickemPoolOpen({ id: pool.id, group_id: settings.group_id, name, created_by: settings.created_by });
  return pool.id;
}

// Rides the 15-minute sync. Follows the most recent Weekly: same host, same
// rules, next week's games. Does nothing until someone starts the first one,
// or after the commish switches repeating off.
export async function sweepWeekly(service: any, now: Date): Promise<{ opened: number }> {
  const { data, error } = await service
    .from("pickem_pools")
    .select("id, name, week, group_id, created_by, variant, use_spread, lock_at, weekly_repeats")
    .eq("is_weekly", true)
    .order("lock_at", { ascending: false })
    .limit(1);
  const last = ((data ?? []) as any[])[0];
  if (error || !last?.weekly_repeats || !readyForNext(new Date(last.lock_at), now)) return { opened: 0 };
  const id = await openWeekly(service, last, last, now);
  return { opened: id ? 1 : 0 };
}
