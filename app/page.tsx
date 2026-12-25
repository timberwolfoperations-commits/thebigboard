import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SignInButton } from "@/components/AuthButtons";
import { STICKERS } from "@/lib/group-colors";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");

  return (
    <div className="grid gap-10 py-6 md:grid-cols-2 md:items-center md:py-14">
      <div>
        <h1 className="font-display text-5xl font-extrabold leading-[0.98] [text-wrap:balance]">
          The game board for your group chat
        </h1>
        <p className="mt-4 max-w-md text-lg text-slate-600">
          Pick&rsquo;em pools, quizzes, slow poker, and any bet you can think of. Both sides sign off, and the
          points live forever. Nobody pays anybody.
        </p>
        {error === "auth" && (
          <p role="alert" className="mt-5 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">
            That sign-in link expired or was already used. Sign in again below.
          </p>
        )}
        <div className="mt-7 max-w-sm">
          <SignInButton />
        </div>
      </div>

      {/* A pretend board: what it looks like with three chats going. */}
      <div aria-label="Example board" role="img" className="space-y-1.5">
        {EXAMPLE.map((e) => (
          <div key={e.title} className="flex items-end justify-between gap-4 rounded-md p-4" style={{ background: e.color }}>
            <span>
              <span className="block text-sm font-semibold">{e.chat}</span>
              <span className="mt-1 block font-display text-2xl font-extrabold leading-tight">{e.title}</span>
            </span>
            <span className="shrink-0 text-right text-[15px] font-semibold">{e.state}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const EXAMPLE = [
  { chat: "College roommates", title: "Sunday pick'em", state: "6 of 8 are in", color: STICKERS[0] },
  { chat: "The cousins", title: "Most steps in January", state: "Uncle Ray leads", color: STICKERS[1] },
  { chat: "Work crew", title: "Friday quiz", state: "Closes at 5", color: STICKERS[3] },
];
