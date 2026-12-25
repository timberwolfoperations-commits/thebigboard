import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadMyGroups } from "@/lib/my-pools";
import { getGroupLifetime } from "@/lib/lifetime";
import { getAvatarMap } from "@/lib/avatars";
import { colorOf, groupColors } from "@/lib/group-colors";
import StandingsBoard, { type Friend } from "@/components/standings-board";

export const metadata: Metadata = { title: "Standings | The Big Board" };

// Everyone you play with, once each, however many chats you share. The
// total adds up only the groups you're both in: you never see points from a
// group you don't belong to.
export default async function StandingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  const groups = await loadMyGroups(supabase, user.id);
  const colors = groupColors(groups.map((g) => g.id).reverse());

  const perGroup = await Promise.all(
    groups.map(async (g) => {
      const [{ data: members }, points] = await Promise.all([
        supabase.from("group_members").select("user_id, profiles(display_name)").eq("group_id", g.id),
        getGroupLifetime(supabase, g.id),
      ]);
      return { groupId: g.id, members: (members ?? []) as any[], points };
    })
  );

  const friends = new Map<string, Friend>();
  for (const g of perGroup) {
    for (const m of g.members) {
      const f: Friend = friends.get(m.user_id) ?? {
        id: m.user_id,
        name: m.profiles?.display_name ?? "Player",
        animal: null,
        by: {},
      };
      const p = g.points.get(m.user_id);
      f.by[g.groupId] = { points: p?.points ?? 0, wins: p?.wins ?? 0 };
      friends.set(m.user_id, f);
    }
  }
  const avatars = await getAvatarMap(supabase, [...friends.keys()]);
  for (const f of friends.values()) f.animal = avatars.get(f.id) ?? null;

  return (
    <StandingsBoard
      me={user.id}
      friends={[...friends.values()]}
      chats={groups.map((g) => ({ id: g.id, name: g.name, color: colorOf(colors, g.id) }))}
    />
  );
}
