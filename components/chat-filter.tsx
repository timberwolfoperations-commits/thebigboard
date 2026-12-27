"use client";

export interface Chat {
  id: string;
  name: string;
  color: string;
}

// The row of chats across the top of a page. Tapping one filters what's
// already on screen; it never navigates, so there's nothing to go back from.
export default function ChatFilter({
  chats,
  value,
  onChange,
  waiting = {},
  min = 2,
}: {
  chats: Chat[];
  value: string | null;
  onChange: (id: string | null) => void;
  // How many things in each chat are waiting on you.
  waiting?: Record<string, number>;
  // Fewest chats worth showing a filter for.
  min?: number;
}) {
  if (chats.length < min) return null;
  const base =
    "relative flex h-11 shrink-0 items-center gap-2 rounded-md px-3.5 text-[15px] font-semibold text-slate-900 transition-transform active:scale-95";
  return (
    <div
      role="group"
      aria-label="Show one chat or all of them"
      className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <button
        type="button"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
        className={`${base} ${value === null ? "bg-slate-900 !text-white" : "bg-slate-100"}`}
      >
        Everyone
      </button>
      {chats.map((c) => {
        const on = value === c.id;
        const n = waiting[c.id] ?? 0;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? null : c.id)}
            className={`${base} ${on ? "ring-[3px] ring-inset ring-slate-900" : value ? "opacity-55" : ""}`}
            style={{ background: c.color }}
          >
            <span className="max-w-40 truncate">{c.name}</span>
            {n > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold text-white">
                {n}
                <span className="sr-only"> waiting on you</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
