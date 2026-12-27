import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isSiteCommissioner } from "@/lib/commissioner";
import { startWeekly } from "@/lib/weekly-actions";
import { SubmitButton } from "@/components/ui";

export default async function StartWeeklyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  if (!isSiteCommissioner(user)) redirect("/dashboard");

  const option = "flex cursor-pointer items-start gap-3 py-3";
  return (
    <div className="space-y-7">
      <Link
        href={`/new?group=${id}`}
        className="inline-block text-[15px] font-semibold text-slate-600 underline-offset-4 hover:underline"
      >
        ← Start something else
      </Link>
      <div>
        <h1 className="font-display text-[2.6rem] font-extrabold leading-none">The Weekly</h1>
        <p className="mt-3 max-w-prose text-[15px] text-slate-700">
          One NFL pick&rsquo;em for everybody. People pick once and compete against everyone, and inside each of
          their chats. The best score in each chat takes 10 points there. Next week&rsquo;s game opens by itself
          the morning after this one ends.
        </p>
      </div>
      <form action={startWeekly.bind(null, id)} className="space-y-6">
        <fieldset>
          <legend className="font-display text-lg font-bold">How do people pick?</legend>
          <div className="mt-2 divide-y divide-slate-200 border-y border-slate-200">
            <label className={option}>
              <input type="radio" name="variant" value="standard" defaultChecked className="mt-1 h-4 w-4 accent-[#16215c]" />
              <span>
                <span className="block font-semibold">Every game</span>
                <span className="text-sm text-slate-600">A point for each winner</span>
              </span>
            </label>
            <label className={option}>
              <input type="radio" name="variant" value="confidence" className="mt-1 h-4 w-4 accent-[#16215c]" />
              <span>
                <span className="block font-semibold">Top 5</span>
                <span className="text-sm text-slate-600">Pick five games and rank them. Quicker to play</span>
              </span>
            </label>
          </div>
        </fieldset>
        <label className={option}>
          <input type="checkbox" name="use_spread" className="mt-1 h-4 w-4 accent-[#16215c]" />
          <span>
            <span className="block font-semibold">Against the spread</span>
            <span className="text-sm text-slate-600">Lines freeze when each week opens</span>
          </span>
        </label>
        <SubmitButton>Open this week&rsquo;s game</SubmitButton>
      </form>
    </div>
  );
}
