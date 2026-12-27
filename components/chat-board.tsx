"use client";

import { useState } from "react";
import { Avatar } from "@/components/Avatar";
import ChatFilter, { type Chat } from "@/components/chat-filter";
import ShareButton from "@/components/share-button";
import { poolOpenText, poolRaceText } from "@/lib/chat-copy";

export interface BoardRow {
  id: string;
  name: string;
  animal: string | null;
  points: number;
  correct: number;
  decided: number;
}

// The leaderboard of a pool anyone can join. Same rows for everybody; a
// chat's colour narrows them to the people in that chat, re-ranked, and the
// share button follows along.
export default function ChatBoard({
  me,
  rows,
  chats,
  pool,
  lock,
  lockKind,
  prize = "",
  url,
  phase,
  imageBase,
}: {
  me: string;
  rows: BoardRow[];
  chats: (Chat & { members: { id: string; name: string }[] })[];
  pool: string;
  lock: string;
  lockKind: "first" | "next" | "pool";
  prize?: string;
  url: string;
  phase: "open" | "race" | "final";
  imageBase: string;
}) {
  const [chatId, setChat] = useState<string | null>(null);
  const chat = chats.find((c) => c.id === chatId) ?? null;
  const ids = chat ? new Set(chat.members.map((m) => m.id)) : null;
  const shown = ids ? rows.filter((r) => ids.has(r.id)) : rows;
  const place = (points: number) => shown.findIndex((r) => r.points === points) + 1;
  const inIds = new Set(rows.map((r) => r.id));

  const title = chat ? `${pool} (${chat.name})` : pool;
  const message =
    phase === "open"
      ? chat
        ? poolOpenText({
            pool,
            lock,
            kind: lockKind,
            inCount: shown.length,
            missing: chat.members.filter((m) => !inIds.has(m.id)).map((m) => m.name),
          })
        : `${poolOpenText({ pool, lock, kind: lockKind, inCount: rows.length, missing: [] }).replace(" Everybody's in.", "")} ${rows.length > 0 ? `${rows.length} in so far. ` : ""}Anyone can play:`
      : poolRaceText({
          pool: title,
          leaders: shown.length > 0 && shown[0].points > 0 ? shown.filter((r) => r.points === shown[0].points).map((r) => r.name) : [],
          points: shown[0]?.points ?? 0,
          over: phase === "final",
        });
  // The prize sells the game; once it's under way the race does.
  const text = prize && phase === "open" ? `${prize}. ${message}` : message;

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-extrabold">{phase === "open" ? "Who's in" : "Leaderboard"}</h2>
        <span className="text-[15px] font-semibold">
          {chat ? `${shown.length} of ${chat.members.length}` : `${shown.length} ${shown.length === 1 ? "person" : "people"}`}
        </span>
      </div>
      <ChatFilter chats={chats} value={chatId} onChange={setChat} min={1} />
      {shown.length === 0 ? (
        <p className="mt-3 text-[15px] text-slate-600">
          {chat ? `Nobody from ${chat.name} is in yet.` : "Nobody's in yet. Be the first."}
        </p>
      ) : (
        <ol className="mt-3 divide-y divide-slate-200 border-y border-slate-200">
          {shown.map((r) => (
            <li key={r.id} className={`flex items-center gap-3 py-2.5 ${r.id === me ? "font-bold" : ""}`}>
              {phase !== "open" && (
                <span className="w-6 text-right font-display text-lg font-bold tabular-nums">{place(r.points)}</span>
              )}
              <Avatar name={r.name} animal={r.animal} size={32} />
              <span className="min-w-0 flex-1 truncate text-base font-semibold">
                {r.name}
                {r.id === me && <span className="font-normal text-slate-500"> (you)</span>}
              </span>
              {phase !== "open" && (
                <span className="text-right">
                  <span className="font-display text-2xl font-extrabold tabular-nums">{r.points}</span>
                  <span className="ml-2 text-sm font-normal tabular-nums text-slate-600">
                    {r.correct} of {r.decided}
                  </span>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4">
        <ShareButton
          key={chatId ?? "all"}
          text={text}
          url={url}
          imageUrl={phase === "open" || shown.length === 0 ? undefined : `${imageBase}${chat ? `&chat=${chat.id}` : ""}`}
          label={
            phase === "open" ? (chat ? `Rally ${chat.name}` : "Invite people") : `Send the ${phase === "final" ? "results" : "board"}${chat ? ` to ${chat.name}` : ""}`
          }
        />
      </div>
    </section>
  );
}
