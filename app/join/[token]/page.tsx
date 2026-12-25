import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { joinGroup } from "@/lib/actions";
import { SignInButton } from "@/components/AuthButtons";
import { Card, SubmitButton } from "@/components/ui";
import { safePath } from "@/lib/safe-path";

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ to?: string }>;
};

// Safe peek: name + member count only, no roster leak.
async function peek(token: string) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_group_by_token", { p_token: token });
  const group = Array.isArray(data) ? data[0] : data;
  return { supabase, group };
}

// `to` is where the link was really headed (a pool, usually). Only pages
// inside this very group count.
function destination(groupId: string, to: string | undefined): string | null {
  const path = safePath(to, "");
  return path.startsWith(`/groups/${groupId}/`) ? path : null;
}

// What the group chat shows under the link.
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { token } = await params;
  const { to } = await searchParams;
  const { group } = await peek(token);
  if (!group) return { title: "The Big Board" };
  const title = `You're invited to ${group.name}`;
  const description = "Make your picks and settle it on The Big Board.";
  const dest = destination(group.id, to);
  const card = dest && /^\/groups\/[^/]+\/(pickem|pools|quiz|poker)\/[^/?#]+$/.test(dest);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      ...(card ? { images: [{ url: `${dest}/opengraph-image`, width: 1200, height: 630 }] } : {}),
    },
    twitter: { card: card ? "summary_large_image" : "summary", title, description },
  };
}

export default async function JoinPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { to } = await searchParams;
  const { supabase, group } = await peek(token);

  if (!group) {
    return (
      <Card className="text-center">
        <p className="font-display text-xl font-bold uppercase tracking-wide">
          That invite link doesn&rsquo;t work.
        </p>
        <p className="mt-1 text-sm text-slate-600">Ask your friend to send a fresh one.</p>
      </Card>
    );
  }

  const dest = destination(group.id, to);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const people = `${group.member_count} ${Number(group.member_count) === 1 ? "person" : "people"} in the group.`;

  if (!user) {
    const next = dest ? `/join/${token}?to=${encodeURIComponent(dest)}` : `/join/${token}`;
    return (
      <Card className="text-center">
        <p className="font-display text-2xl font-bold uppercase leading-tight tracking-wide">
          You&rsquo;re invited to {group.name}
        </p>
        <p className="mt-1 text-sm text-slate-600">{people} Sign in to claim your seat.</p>
        <div className="mt-5">
          <SignInButton next={next} />
        </div>
      </Card>
    );
  }

  // Already in: a link from the chat should just open the thing.
  const { data: membership } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("group_id", group.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership) redirect(dest ?? `/groups/${group.id}`);

  return (
    <Card className="text-center">
      <p className="font-display text-2xl font-bold uppercase leading-tight tracking-wide">Join {group.name}?</p>
      <p className="mt-1 text-sm text-slate-600">{people}</p>
      <form action={joinGroup} className="mt-5">
        <input type="hidden" name="token" value={token} />
        {dest && <input type="hidden" name="to" value={dest} />}
        <SubmitButton>Yes, I&rsquo;m in</SubmitButton>
      </form>
    </Card>
  );
}
