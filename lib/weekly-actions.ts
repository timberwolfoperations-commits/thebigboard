"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isSiteCommissioner } from "@/lib/commissioner";
import { CONFIDENCE_PICK_COUNT } from "@/lib/pickem-scoring";
import { UserError, dbError } from "@/lib/user-error";
import { openWeekly } from "@/lib/weekly";

async function me() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  return { supabase, user };
}

export async function startWeekly(groupId: string, formData: FormData) {
  const { supabase, user } = await me();
  if (!isSiteCommissioner(user)) throw new UserError("Only the site commissioner runs The Weekly.");
  const { data: member } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member) throw new UserError("You're not in this group.");

  const service = createServiceClient();
  const now = new Date();
  const { data: running, error } = await service
    .from("pickem_pools")
    .select("id")
    .eq("is_weekly", true)
    .gt("lock_at", now.toISOString())
    .limit(1);
  if (error) throw new UserError("The Weekly needs its database script (037) first.");
  if ((running ?? []).length > 0) throw new UserError("This week's game is already open.");

  const { data: last } = await service
    .from("pickem_pools")
    .select("id, name, week")
    .eq("is_weekly", true)
    .order("lock_at", { ascending: false })
    .limit(1);
  const id = await openWeekly(
    service,
    {
      group_id: groupId,
      created_by: user.id,
      variant: formData.get("variant") === "confidence" ? "confidence" : "standard",
      use_spread: formData.get("use_spread") != null,
    },
    ((last ?? []) as any[])[0] ?? null,
    now
  );
  if (!id) throw new UserError("There aren't enough NFL games coming up to open one yet.");
  revalidatePath("/dashboard");
  redirect(`/groups/${groupId}/pickem/${id}`);
}

export async function setWeeklyRepeats(poolId: string, on: boolean) {
  const { user } = await me();
  if (!isSiteCommissioner(user)) throw new UserError("Only the site commissioner runs The Weekly.");
  const { data, error } = await createServiceClient()
    .from("pickem_pools")
    .update({ weekly_repeats: on })
    .eq("id", poolId)
    .eq("is_weekly", true)
    .select("group_id");
  if (error) throw dbError(error);
  if (!data?.length) throw new UserError("Pool not found.");
  revalidatePath(`/groups/${data[0].group_id}/pickem/${poolId}`);
}

// Fill in this pool from picks I've already made somewhere else. Only games
// that are still open and that I haven't picked here: it never overwrites.
export async function copyPicks(poolId: string, sourcePoolId: string) {
  const { supabase, user } = await me();
  const now = Date.now();
  const [{ data: pools }, { data: links }, { data: mine }] = await Promise.all([
    supabase.from("pickem_pools").select("id, group_id, variant, lock_at").in("id", [poolId, sourcePoolId]),
    supabase.from("pickem_pool_games").select("game_id, games(starts_at)").eq("pool_id", poolId),
    supabase
      .from("pickem_picks")
      .select("pool_id, game_id, picked_team, confidence")
      .eq("user_id", user.id)
      .in("pool_id", [poolId, sourcePoolId]),
  ]);
  const target = ((pools ?? []) as any[]).find((p) => p.id === poolId);
  if (!target) throw new UserError("Pool not found.");
  if (new Date(target.lock_at).getTime() <= now) throw new UserError("Picks are locked.");
  if (target.variant === "over_under") throw new UserError("Those picks don't fit this pool.");

  const open = new Set(
    ((links ?? []) as any[]).filter((l) => new Date(l.games?.starts_at ?? 0).getTime() > now).map((l) => l.game_id)
  );
  const here = ((mine ?? []) as any[]).filter((p) => p.pool_id === poolId);
  const picked = new Set(here.map((p) => p.game_id));
  let from = ((mine ?? []) as any[]).filter(
    (p) => p.pool_id === sourcePoolId && open.has(p.game_id) && !picked.has(p.game_id)
  );
  if (target.variant === "confidence") {
    // Keep each pick's rank, skipping any rank already spent here.
    const used = new Set(here.map((p) => Number(p.confidence)));
    from = from
      .filter((p) => p.confidence != null && !used.has(Number(p.confidence)))
      .slice(0, Math.max(0, CONFIDENCE_PICK_COUNT - here.length));
  }
  if (from.length === 0) throw new UserError("Nothing left to fill in.");

  const { error } = await supabase.from("pickem_picks").insert(
    from.map((p) => ({
      pool_id: poolId,
      user_id: user.id,
      game_id: p.game_id,
      picked_team: p.picked_team,
      confidence: target.variant === "confidence" ? p.confidence : null,
    }))
  );
  if (error) throw dbError(error);
  revalidatePath(`/groups/${target.group_id}/pickem/${poolId}`);
}

// What this week's winner gets, in the commissioner's own words. A promise
// from a person, shown and nothing more: the site never handles money. Kept
// in the pool's description, which openWeekly leaves blank, so a prize never
// rolls into next week by itself.
export async function setWeeklyPrize(poolId: string, formData: FormData) {
  const { user } = await me();
  if (!isSiteCommissioner(user)) throw new UserError("Only the site commissioner runs The Weekly.");
  const prize = String(formData.get("prize") ?? "").replace(/\s+/g, " ").trim();
  if (prize.length > 80) throw new UserError("Keep the prize under 80 characters.");
  const { data, error } = await createServiceClient()
    .from("pickem_pools")
    .update({ description: prize })
    .eq("id", poolId)
    .eq("is_weekly", true)
    .select("group_id");
  if (error) throw dbError(error);
  if (!data?.length) throw new UserError("Pool not found.");
  revalidatePath("/dashboard");
  revalidatePath(`/groups/${data[0].group_id}/pickem/${poolId}`);
}
