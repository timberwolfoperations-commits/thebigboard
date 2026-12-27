import { ImageResponse } from "next/og";
import { createServiceClient } from "@/lib/supabase/service";
import { weeklyOffer } from "@/lib/weekly-logic";
import { ogCard, OG_SIZE } from "@/lib/og-card";

export const size = OG_SIZE;
export const contentType = "image/png";

// The preview image a shared pick'em link shows (WhatsApp, iMessage, …).
// Runs server-side with the service client so link crawlers — which are
// never signed in — still get the pool's name. Falls back to the generic
// card when the pool can't be read.
export default async function Image({
  params,
}: {
  params: Promise<{ id: string; poolId: string }>;
}) {
  const { id, poolId } = await params;
  let title = "The Big Board";
  let subtitle = "Friendly bets, settled properly.";
  try {
    const supabase = createServiceClient();
    const [{ data: pool }, { data: group }, { count }] = await Promise.all([
      supabase
        .from("pickem_pools")
        .select("*")
        .eq("id", poolId)
        .maybeSingle(),
      supabase.from("groups").select("name").eq("id", id).maybeSingle(),
      supabase
        .from("pickem_pool_games")
        .select("game_id", { count: "exact", head: true })
        .eq("pool_id", poolId),
    ]);
    if (pool) {
      title = pool.name;
      subtitle = `${pool.is_public ? "Open to anyone" : (group?.name ?? "The Big Board")} · ${count ?? 0} games`;
      // The offer is what gets the tap, so it goes big.
      const offer = weeklyOffer(pool);
      if (offer) [title, subtitle] = [offer, pool.name];
    }
  } catch {
    // Generic card — a missing pool never breaks the preview.
  }
  return new ImageResponse(ogCard({ title, subtitle }), { ...OG_SIZE });
}
