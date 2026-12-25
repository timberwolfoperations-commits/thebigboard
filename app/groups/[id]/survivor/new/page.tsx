import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createSurvivorPool } from "@/lib/survivor-actions";
import { Card, Field, SectionTitle, SubmitButton, inputClass } from "@/components/ui";
import LockdownNotice from "@/components/lockdown-notice";
import { creationLockedForGroup } from "@/lib/commissioner";

function fmtKickoff(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function NewSurvivorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  const { data: member } = await supabase
    .from("group_members")
    .select("user_id, role")
    .eq("group_id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member) redirect("/dashboard");
  if (creationLockedForGroup(user, member.role)) return <LockdownNotice groupId={id} />;

  // Start weeks on offer: any NFL week whose first game hasn't kicked off.
  const { data: games } = await supabase
    .from("games")
    .select("season, week, starts_at")
    .eq("sport", "NFL")
    .gte("starts_at", new Date().toISOString())
    .order("starts_at", { ascending: true });
  const firstByWeek = new Map<string, { season: number; week: number; starts_at: string }>();
  for (const g of (games ?? []) as any[]) {
    const key = `${g.season}:${g.week}`;
    if (!firstByWeek.has(key)) {
      firstByWeek.set(key, { season: g.season, week: g.week, starts_at: g.starts_at });
    }
  }
  const options = [...firstByWeek.values()];

  const create = createSurvivorPool.bind(null, id);

  return (
    <div className="space-y-6">
      <Link href={`/new?group=${id}`} className="inline-block text-[15px] font-semibold text-slate-600 underline-offset-4 hover:underline">
        ← Start something else
      </Link>
      <div>
        <SectionTitle>New survivor pool</SectionTitle>
        {options.length === 0 ? (
          <Card>
            <p className="text-sm text-slate-500">
              No upcoming NFL weeks are loaded yet — games load about a week ahead, so
              check back closer to the week you want to start.
            </p>
          </Card>
        ) : (
          <Card>
            <form action={create} className="space-y-4">
              <Field label="Pool name">
                <input name="name" defaultValue="NFL Survivor" className={inputClass} />
              </Field>
              <Field label="Starts">
                <select name="start" className={inputClass} defaultValue={`${options[0].season}:${options[0].week}`}>
                  {options.map((o) => (
                    <option key={`${o.season}:${o.week}`} value={`${o.season}:${o.week}`}>
                      Week {o.week} · first game {fmtKickoff(o.starts_at)} ET
                    </option>
                  ))}
                </select>
              </Field>
              <p className="text-xs leading-relaxed text-slate-500">
                Everyone gets one entry. Pick one team a week — win and advance, lose and
                you&rsquo;re out, no team twice. Entries close at the first kickoff of the
                start week.
              </p>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  name="is_public"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#d3163a]"
                />
                <span>
                  <span className="font-medium">Open pool — anyone signed in can join</span>
                  <span className="block text-xs text-slate-500">
                    Shows up in everyone&rsquo;s Open pools list. Guests play this pool only —
                    they don&rsquo;t join the group.
                  </span>
                </span>
              </label>
              <SubmitButton>Create survivor pool</SubmitButton>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
