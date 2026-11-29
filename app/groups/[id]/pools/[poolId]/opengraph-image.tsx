import { ImageResponse } from "next/og";
import { createServiceClient } from "@/lib/supabase/service";
import { ogCard, OG_SIZE } from "@/lib/og-card";

export const size = OG_SIZE;
export const contentType = "image/png";

// The preview image a shared pool link shows (WhatsApp, iMessage, …).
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
    const [{ data: pool }, { data: group }] = await Promise.all([
      supabase
        .from("pools")
        .select("name, budget, roster_size")
        .eq("id", poolId)
        .maybeSingle(),
      supabase.from("groups").select("name").eq("id", id).maybeSingle(),
    ]);
    if (pool) {
      title = pool.name;
      subtitle = `${group?.name ?? "The Big Board"} · $${pool.budget} cap · ${pool.roster_size} players`;
    }
  } catch {
    // Generic card — a missing pool never breaks the preview.
  }
  return new ImageResponse(ogCard({ title, subtitle }), { ...OG_SIZE });
}
