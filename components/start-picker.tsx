"use client";

import { useState } from "react";
import Link from "next/link";
import { createGroup, joinGroup } from "@/lib/actions";
import { inputClass, SubmitButton } from "@/components/ui";
import type { Chat } from "@/components/chat-filter";

const GAMES = [
  { path: "pickem/weekly", title: "The Weekly", desc: "One NFL pick'em for everybody, every week", boss: true },
  { path: "bets/new", title: "Bet", desc: "You against them, on anything", anyone: true },
  { path: "pickem/new", title: "Pick'em", desc: "Pick winners, or over and under on players" },
  { path: "pools/new", title: "Roster pool", desc: "Pick players under a salary cap" },
  { path: "survivor/new", title: "Survivor", desc: "One team a week. Lose and you're out" },
  { path: "quiz/new", title: "Quiz", desc: "Same questions for everyone, 15 seconds each" },
  { path: "poker/new", title: "Poker", desc: "Hold'em a move at a time, over a few days" },
];

export default function StartPicker({
  chats,
  initial,
  canCreateGroup,
  boss,
}: {
  chats: (Chat & { canRun: boolean })[];
  initial: string | null;
  canCreateGroup: boolean;
  boss: boolean;
}) {
  const [id, setId] = useState(initial);
  const chat = chats.find((c) => c.id === id) ?? null;
  const games = GAMES.filter((g) => (g.boss ? boss : g.anyone || chat?.canRun));

  return (
    <div className="space-y-9">
      <h1 className="font-display text-[2.6rem] font-extrabold leading-none">Start something</h1>

      {chats.length > 0 && (
        <fieldset>
          <legend className="mb-3 font-display text-lg font-bold">Which chat is it for?</legend>
          <div className="flex flex-wrap gap-1.5">
            {chats.map((c) => (
              <label key={c.id} className="cursor-pointer">
                <input
                  type="radio"
                  name="chat"
                  checked={c.id === id}
                  onChange={() => setId(c.id)}
                  className="peer sr-only"
                />
                <span
                  className="flex h-11 items-center rounded-md px-3.5 text-[15px] font-semibold text-slate-900 opacity-55 peer-checked:opacity-100 peer-checked:ring-[3px] peer-checked:ring-inset peer-checked:ring-slate-900 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2"
                  style={{ background: c.color }}
                >
                  {c.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {chat && (
        <section>
          <h2 className="mb-2 font-display text-lg font-bold">What are you playing?</h2>
          <ul className="divide-y divide-slate-200 border-y border-slate-200">
            {games.map((g) => (
              <li key={g.path}>
                <Link href={`/groups/${chat.id}/${g.path}`} className="block py-3.5 hover:text-accent">
                  <span className="block font-display text-xl font-extrabold leading-tight">{g.title}</span>
                  <span className="mt-0.5 block text-[15px] text-slate-600">{g.desc}</span>
                </Link>
              </li>
            ))}
          </ul>
          {!chat.canRun && (
            <p className="mt-3 text-[15px] text-slate-600">
              Pools, quizzes and poker are started by an admin of {chat.name}. Anyone can start a bet.
            </p>
          )}
        </section>
      )}

      <section className="grid gap-6 sm:grid-cols-2">
        <form action={joinGroup}>
          <label className="block">
            <span className="mb-2 block font-display text-lg font-bold">Got an invite link?</span>
            <input name="token" required placeholder="Paste it here" className={inputClass} />
          </label>
          <div className="mt-3">
            <SubmitButton>Join the group</SubmitButton>
          </div>
        </form>
        {canCreateGroup && (
          <form action={createGroup}>
            <label className="block">
              <span className="mb-2 block font-display text-lg font-bold">Add another chat</span>
              <input name="name" required maxLength={60} placeholder="What's the chat called?" className={inputClass} />
            </label>
            <div className="mt-3">
              <SubmitButton>Create group</SubmitButton>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
