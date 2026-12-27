"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import ChatFilter, { type Chat } from "@/components/chat-filter";
import { EVERYONE } from "@/lib/everyone";
import Sticker from "@/components/sticker";
import LiveGames, { type LiveCardData } from "@/components/happening-pool-card";

// Home: every game from every chat on one board. The sticker colour says
// whose it is, the filter narrows it, and nothing makes you go into a group
// first.

export interface Move {
  href: string;
  title: string;
  groupId: string;
  cta: string;
  prize?: string;
  detail: string;
}
export interface Row {
  key: string;
  href: string;
  title: string;
  groupId: string;
  groupName: string;
  // Right-hand side: where you stand, or what state it's in.
  value: string;
  note?: string;
  strong?: boolean;
  live?: LiveCardData | null;
}

export default function HomeBoard({
  chats,
  initialChat,
  moves,
  live,
  finished,
  settled,
  openPools,
}: {
  chats: Chat[];
  initialChat: string | null;
  moves: Move[];
  live: Row[];
  finished: Row[];
  settled: Row[];
  openPools: ReactNode;
}) {
  const [chat, setChat] = useState<string | null>(initialChat);
  const colors = Object.fromEntries(chats.map((c) => [c.id, c]));
  const mine = <T extends { groupId: string }>(list: T[]) =>
    chat ? list.filter((x) => x.groupId === chat || x.groupId === EVERYONE) : list;
  const waiting: Record<string, number> = {};
  for (const m of moves) waiting[m.groupId] = (waiting[m.groupId] ?? 0) + 1;

  function pick(id: string | null) {
    setChat(id);
    // Keep the address honest so refresh and share keep the filter.
    window.history.replaceState(null, "", id ? `/dashboard?group=${id}` : "/dashboard");
  }

  const myMoves = mine(moves);
  // Anything waiting on you is already up top; don't list it twice.
  const waitingHrefs = new Set(moves.map((m) => m.href));
  const onNow = live.filter((r) => !waitingHrefs.has(r.href));
  const current = chat ? colors[chat] : null;

  return (
    <div className="space-y-9">
      <div className="space-y-2">
        <ChatFilter chats={chats} value={chat} onChange={pick} waiting={waiting} />
        {current && (
          <p className="text-[15px] text-slate-600">
            <Link href={`/groups/${current.id}`} className="font-semibold text-slate-900 underline underline-offset-4">
              Members, invites and history for {current.name}
            </Link>
          </p>
        )}
      </div>

      <section>
        <h1 className="font-display text-[2.6rem] font-extrabold leading-none">
          {myMoves.length > 0 ? "Your move" : "You're all caught up"}
        </h1>
        {myMoves.length > 0 ? (
          <div className="mt-4 space-y-1.5">
            {myMoves.map((m) => (
              <Link
                key={m.href}
                href={m.href}
                className="group flex items-end justify-between gap-4 rounded-md p-4 text-slate-900"
                style={{ background: colors[m.groupId]?.color ?? "var(--color-slate-100)" }}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{colors[m.groupId]?.name ?? "Everyone"}</span>
                  <span className="mt-1 block font-display text-2xl font-extrabold leading-tight [text-wrap:balance]">
                    {m.title}
                  </span>
                  {m.prize && (
                    <span className="mt-1.5 block text-[15px] font-bold">
                      <span className="bg-[#ffd23f] box-decoration-clone px-1.5 py-0.5">{m.prize}</span>
                    </span>
                  )}
                  <span className="mt-1 block text-[15px]">{m.detail}</span>
                </span>
                <span className="shrink-0 rounded-md bg-slate-900 px-4 py-3 text-[15px] font-semibold text-white group-hover:bg-slate-700">
                  {m.cta}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-[15px] text-slate-600">
            Nobody&rsquo;s waiting on you.{" "}
            <Link
              href={chat ? `/new?group=${chat}` : "/new"}
              className="font-semibold text-slate-900 underline underline-offset-4"
            >
              Start something
            </Link>
            .
          </p>
        )}
      </section>

      <Section title="On now" rows={mine(onNow)} colors={colors} empty={myMoves.length > 0 ? "Nothing else running right now." : "Nothing running right now."} />
      {!chat && openPools}
      <Fold title="Final, no winner crowned yet" rows={mine(finished)} colors={colors} />
      <Fold title="Settled" rows={mine(settled)} colors={colors} />
    </div>
  );
}

function BoardRow({ r, colors }: { r: Row; colors: Record<string, Chat> }) {
  return (
    <li className="py-3">
      <Link href={r.href} className="flex items-center justify-between gap-4 rounded-md hover:text-accent">
        <span className="min-w-0">
          <span className="block truncate font-display text-lg font-bold leading-snug">{r.title}</span>
          <span className="mt-1 flex items-center gap-2 text-sm text-slate-600">
            <Sticker name={r.groupName} color={colors[r.groupId]?.color ?? "var(--color-slate-100)"} />
            {r.note && <span className="truncate">{r.note}</span>}
          </span>
        </span>
        <span
          className={`shrink-0 text-right tabular-nums ${
            r.strong ? "font-display text-lg font-bold" : "text-[15px] text-slate-600"
          }`}
        >
          {r.value}
        </span>
      </Link>
      {r.live && <LiveGames poolKey={r.key} live={r.live} />}
    </li>
  );
}

function Rows({ rows, colors }: { rows: Row[]; colors: Record<string, Chat> }) {
  return (
    <ul className="divide-y divide-slate-200 border-y border-slate-200">
      {rows.map((r) => (
        <BoardRow key={r.key} r={r} colors={colors} />
      ))}
    </ul>
  );
}

function Section({
  title,
  rows,
  colors,
  empty,
}: {
  title: string;
  rows: Row[];
  colors: Record<string, Chat>;
  empty: string;
}) {
  return (
    <section>
      <h2 className="mb-2 font-display text-2xl font-extrabold">{title}</h2>
      {rows.length > 0 ? <Rows rows={rows} colors={colors} /> : <p className="text-[15px] text-slate-600">{empty}</p>}
    </section>
  );
}

function Fold({ title, rows, colors }: { title: string; rows: Row[]; colors: Record<string, Chat> }) {
  if (rows.length === 0) return null;
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md [&::-webkit-details-marker]:hidden">
        <span className="font-display text-lg font-bold">
          {title} <span className="font-normal text-slate-500">{rows.length}</span>
        </span>
        <span className="text-[15px] font-semibold underline underline-offset-4 group-open:hidden">Show</span>
        <span className="hidden text-[15px] font-semibold underline underline-offset-4 group-open:inline">Hide</span>
      </summary>
      <div className="mt-2">
        <Rows rows={rows} colors={colors} />
      </div>
    </details>
  );
}
