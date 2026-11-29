import { ImageResponse } from "next/og";
import { createServiceClient } from "@/lib/supabase/service";
import { ogCard, OG_SIZE } from "@/lib/og-card";

export const size = OG_SIZE;
export const contentType = "image/png";

// The preview image a shared quiz link shows (WhatsApp, iMessage, …).
// Runs server-side with the service client so link crawlers — which are
// never signed in — still get the quiz's name. Falls back to the generic
// card when the quiz can't be read.
export default async function Image({
  params,
}: {
  params: Promise<{ id: string; quizId: string }>;
}) {
  const { id, quizId } = await params;
  let title = "The Big Board";
  let subtitle = "Friendly bets, settled properly.";
  try {
    const supabase = createServiceClient();
    const [{ data: quiz }, { data: group }] = await Promise.all([
      supabase
        .from("quizzes")
        .select("title, category_label, question_count")
        .eq("id", quizId)
        .maybeSingle(),
      supabase.from("groups").select("name").eq("id", id).maybeSingle(),
    ]);
    if (quiz) {
      title = quiz.title;
      subtitle = `${group?.name ?? "The Big Board"} · ${quiz.category_label} · ${quiz.question_count} questions`;
    }
  } catch {
    // Generic card — a missing quiz never breaks the preview.
  }
  return new ImageResponse(ogCard({ title, subtitle }), { ...OG_SIZE });
}
