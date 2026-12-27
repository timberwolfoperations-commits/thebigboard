import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { loadMyGroups } from "@/lib/my-pools";
import { COMMISSIONER_LOCKDOWN, isSiteCommissioner } from "@/lib/commissioner";
import { colorOf, groupColors } from "@/lib/group-colors";
import StartPicker from "@/components/start-picker";

export const metadata: Metadata = { title: "Start something | The Big Board" };

// One place to start anything, from anywhere: pick the chat, pick the game.
export default async function NewPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const groups = await loadMyGroups(supabase, user.id);
  const colors = groupColors(groups.map((g) => g.id).reverse());
  const { group } = await searchParams;
  const last = (await cookies()).get("bb-last-group")?.value;
  const known = (id: string | undefined) => (id && groups.some((g) => g.id === id) ? id : null);
  const boss = isSiteCommissioner(user);

  return (
    <StartPicker
      chats={groups.map((g) => ({
        id: g.id,
        name: g.name,
        color: colorOf(colors, g.id),
        // The same rule the server enforces when you submit.
        canRun: !COMMISSIONER_LOCKDOWN || boss || g.role === "admin",
      }))}
      initial={known(group) ?? known(last) ?? groups[0]?.id ?? null}
      boss={boss}
      canCreateGroup={!COMMISSIONER_LOCKDOWN || boss}
    />
  );
}
