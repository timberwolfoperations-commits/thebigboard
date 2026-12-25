"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Four places, the same on phone and desktop. There is no Groups tab on
// purpose: every chat is already on the board, one tap away in the filter.
const icon = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "square",
  className: "h-6 w-6",
  "aria-hidden": true,
} as const;

const PLACES = [
  {
    href: "/dashboard",
    label: "Board",
    match: (p: string) => p === "/dashboard" || /^\/(groups|pools)/.test(p),
    icon: (
      <svg {...icon}>
        <path d="M4 5h16M4 12h16M4 19h10" />
      </svg>
    ),
  },
  {
    href: "/standings",
    label: "Standings",
    match: (p: string) => p.startsWith("/standings"),
    icon: (
      <svg {...icon}>
        <path d="M5 20v-6M12 20V4M19 20v-10" />
      </svg>
    ),
  },
  {
    href: "/new",
    label: "Start",
    match: (p: string) => p.startsWith("/new"),
    icon: (
      <svg {...icon}>
        <path d="M12 5v14M5 12h14" />
      </svg>
    ),
  },
  {
    href: "/profile",
    label: "You",
    match: (p: string) => p.startsWith("/profile"),
    icon: (
      <svg {...icon}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5" />
      </svg>
    ),
  },
];

export default function SiteNav({ place }: { place: "top" | "bottom" }) {
  const pathname = usePathname() ?? "";
  if (place === "top") {
    return (
      <nav aria-label="Main" className="hidden gap-1 md:flex">
        {PLACES.map((t) => {
          const on = t.match(pathname);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={`rounded-md px-3 py-2 text-[15px] font-semibold ${
                on ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="flex">
        {PLACES.map((t) => {
          const on = t.match(pathname);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={`flex flex-1 flex-col items-center gap-0.5 pb-2 pt-2.5 text-xs font-semibold ${
                on ? "text-slate-900 shadow-[inset_0_3px_0_var(--color-slate-900)]" : "text-slate-500"
              }`}
            >
              {t.icon}
              {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
