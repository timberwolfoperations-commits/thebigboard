import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { createClient } from "@/lib/supabase/server";
import { loadMyGroups } from "@/lib/my-pools";
import { colorOf, groupColors, STICKERS } from "@/lib/group-colors";
import { computePickemLeaderboard } from "@/lib/pickem-scoring";
import { computeEntryScores } from "@/lib/pool-scoring";
import { RESULTS_SIZE, resultsCard, type ResultRow } from "@/lib/results-card";

// A picture of a leaderboard, for the share button. Runs as the signed-in
// player, so it can only ever show a board they could open themselves.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const poolId = q.get("pool") ?? "";
  const kind = q.get("kind") === "roster" ? "roster" : "pickem";
  const chatId = q.get("chat");
  const none = () => new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return none();

  const { data: pool } = await supabase
    .from(kind === "roster" ? "pools" : "pickem_pools")
    .select("id, name, group_id")
    .eq("id", poolId)
    .maybeSingle();
  if (!pool) return none();

  const { data: links } = await supabase
    .from(kind === "roster" ? "pool_games" : "pickem_pool_games")
    .select("games(status)")
    .eq("pool_id", poolId);
  const statuses = ((links ?? []) as any[]).map((l) => l.games?.status);
  // Nothing to brag about before a game has started.
  if (statuses.length === 0 || statuses.every((s) => s === "scheduled")) return none();

  let rows: (ResultRow & { id: string })[] =
    kind === "roster"
      ? (await computeEntryScores(supabase, poolId)).entries.map((e) => ({ id: e.userId, name: e.displayName, points: e.total }))
      : (await computePickemLeaderboard(supabase, poolId)).map((r) => ({ id: r.user_id, name: r.display_name, points: r.points }));

  const groups = await loadMyGroups(supabase, user.id);
  const chat = chatId ? groups.find((g) => g.id === chatId) : null;
  if (chatId) {
    if (!chat) return none();
    const { data: members } = await supabase.from("group_members").select("user_id").eq("group_id", chatId);
    const ids = new Set(((members ?? []) as any[]).map((m) => m.user_id));
    rows = rows.filter((r) => ids.has(r.id));
  }
  if (rows.length === 0) return none();

  const colors = groupColors(groups.map((g) => g.id).reverse());
  const owner = chat?.id ?? pool.group_id;
  const [bold, medium] = await Promise.all(
    ["Archivo-Bold.ttf", "Archivo-Medium.ttf"].map((f) => readFile(join(process.cwd(), "app/fonts", f)))
  );
  return new ImageResponse(
    resultsCard({
      pool: pool.name,
      chat: chat?.name ?? null,
      over: statuses.every((s) => s === "final"),
      color: owner in colors ? colorOf(colors, owner) : STICKERS[0],
      rows,
    }),
    {
      ...RESULTS_SIZE,
      fonts: [
        { name: "Archivo", data: bold, weight: 800 },
        { name: "Archivo", data: medium, weight: 600 },
      ],
      headers: { "Cache-Control": "private, max-age=60" },
    }
  );
}
