"use client";

import { useState } from "react";
import { Avatar } from "@/components/Avatar";
import ChatFilter, { type Chat } from "@/components/chat-filter";

export interface Friend {
  id: string;
  name: string;
  animal: string | null;
  by: Record<string, { points: number; wins: number }>; // per shared group
}

export default function StandingsBoard({
  me,
  friends,
  chats,
}: {
  me: string;
  friends: Friend[];
  chats: Chat[];
}) {
  const [chat, setChat] = useState<string | null>(null);
  const rows = friends
    .filter((f) => !chat || f.by[chat])
    .map((f) => {
      const parts = chat ? [f.by[chat]] : Object.values(f.by);
      return {
        ...f,
        points: parts.reduce((s, p) => s + p.points, 0),
        wins: parts.reduce((s, p) => s + p.wins, 0),
      };
    })
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
  const top = Math.max(1, rows[0]?.points ?? 0);
  // Ties share a place.
  const place = (points: number) => rows.findIndex((r) => r.points === points) + 1;

  return (
    <div className="space-y-6">
      <ChatFilter chats={chats} value={chat} onChange={setChat} />
      <div>
        <h1 className="font-display text-[2.6rem] font-extrabold leading-none">Standings</h1>
        <p className="mt-2 text-[15px] text-slate-600">
          {chat
            ? `All-time points in ${chats.find((c) => c.id === chat)?.name}.`
            : "Everyone you play with, all your chats added up."}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-[15px] text-slate-600">Join a group and the people in it show up here.</p>
      ) : (
        <ol className="divide-y divide-slate-200 border-y border-slate-200">
          {rows.map((r) => (
            <li key={r.id} className={`py-3 ${r.id === me ? "font-bold" : ""}`}>
              <div className="flex items-center gap-3">
                <span className="w-6 text-right font-display text-lg font-bold tabular-nums">{place(r.points)}</span>
                <Avatar name={r.name} animal={r.animal} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">
                    {r.name}
                    {r.id === me && <span className="font-normal text-slate-500"> (you)</span>}
                  </span>
                  <span className="block text-sm font-normal text-slate-600">
                    {r.wins} {r.wins === 1 ? "win" : "wins"}
                  </span>
                </span>
                <span className="font-display text-2xl font-extrabold tabular-nums">{r.points}</span>
              </div>
              {/* Where the points came from, in each chat's colour. */}
              {r.points > 0 && (
                <div aria-hidden className="ml-9 mt-2 flex h-2.5 gap-px" style={{ width: `calc(${(r.points / top) * 100}% - 2.25rem)` }}>
                  {chats
                    .filter((c) => (!chat || c.id === chat) && (r.by[c.id]?.points ?? 0) > 0)
                    .map((c) => (
                      <span key={c.id} style={{ background: c.color, flexGrow: r.by[c.id].points, flexBasis: 0 }} />
                    ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
