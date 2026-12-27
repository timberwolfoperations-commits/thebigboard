"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { assertCanAdministerForGroup } from "@/lib/commissioner";
import { UserError, dbError } from "@/lib/user-error";
import { loadSeasonForPool, loadSeasonWinners } from "@/lib/season";
import type { PoolKind } from "@/lib/auto-award";

// Take a crown back: a stat correction, a bad line, the wrong name. The
// points come off and the pool waits for the commish; it won't settle
// itself again.
export async function undoAward(kind: PoolKind, poolId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const table = kind === "pickem" ? "pickem_pools" : "pools";
  const { data: pool } = await supabase
    .from(table)
    .select("id, group_id, created_by, winner_user_id")
    .eq("id", poolId)
    .maybeSingle();
  if (!pool) throw new UserError("Pool not found.");
  const { data: member } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", pool.group_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member) throw new UserError("You're not in this group.");
  assertCanAdministerForGroup(user, member.role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish can take a win back.");
  if (!pool.winner_user_id) throw new UserError("This pool doesn't have a winner.");

  if (kind === "pickem") {
    const linked = await loadSeasonForPool(supabase, poolId);
    if (linked && (await loadSeasonWinners(supabase, linked.season.id)).length > 0) {
      throw new UserError("This week's season already has a champion, so its results are locked in.");
    }
  }

  // Switch auto-award off in the same write, so a sweep can't slip in
  // between and crown them again.
  const service = createServiceClient();
  if (kind === "pickem") {
    const { error } = await service.from("pickem_pool_winners").delete().eq("pool_id", poolId);
    if (error) throw dbError(error);
    // Not an error worth stopping for before migration 037.
    await service.from("pickem_chat_winners").delete().eq("pool_id", poolId);
  }
  const { error } = await service
    .from(table)
    .update({ winner_user_id: null, auto_award: false })
    .eq("id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/${kind === "pickem" ? "pickem" : "pools"}/${poolId}`);
  revalidatePath(`/groups/${pool.group_id}`);
}
