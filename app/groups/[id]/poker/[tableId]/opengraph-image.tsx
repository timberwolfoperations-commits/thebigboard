import { ImageResponse } from "next/og";
import { createServiceClient } from "@/lib/supabase/service";
import { ogCard, OG_SIZE } from "@/lib/og-card";

export const size = OG_SIZE;
export const contentType = "image/png";

// The preview image a shared poker link shows (WhatsApp, iMessage, …).
// Runs server-side with the service client so link crawlers — which are
// never signed in — still get the table's name. Falls back to the generic
// card when the table can't be read.
export default async function Image({
  params,
}: {
  params: Promise<{ id: string; tableId: string }>;
}) {
  const { id, tableId } = await params;
  let title = "The Big Board";
  let subtitle = "Friendly bets, settled properly.";
  try {
    const supabase = createServiceClient();
    const [{ data: table }, { data: group }] = await Promise.all([
      supabase
        .from("poker_tables")
        .select("name, status, hand_no")
        .eq("id", tableId)
        .maybeSingle(),
      supabase.from("groups").select("name").eq("id", id).maybeSingle(),
    ]);
    if (table) {
      title = table.name;
      const state =
        table.status === "lobby"
          ? "Lobby"
          : table.status === "complete"
            ? "Complete"
            : `Hand ${table.hand_no}`;
      subtitle = `${group?.name ?? "The Big Board"} · Poker · ${state}`;
    }
  } catch {
    // Generic card — a missing table never breaks the preview.
  }
  return new ImageResponse(ogCard({ title, subtitle }), { ...OG_SIZE });
}
