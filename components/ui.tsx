"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
      {children}
    </div>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="mb-3 font-display text-xl font-semibold uppercase tracking-wider text-slate-900">
      {children}
    </h2>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

// text-base on phones: iOS zooms the whole page when a focused field is
// smaller than 16px.
export const inputClass =
  "w-full rounded-xl border border-slate-300 px-3 py-2 text-base outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 sm:text-sm";

// Same as inputClass but without the baked-in w-full. Use this when a
// field needs an explicit width (w-16, sm:w-24, flex-1...) — stacking
// another width on top of inputClass's w-full loses the cascade fight
// unpredictably and blows the field out to full width.
export const fieldClass = inputClass.replace("w-full", "").trim();

export function SubmitButton({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  const { pending } = useFormStatus();
  const off = pending || disabled;
  return (
    <button
      type="submit"
      disabled={off}
      className="rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {pending ? "Working…" : children}
    </button>
  );
}

export function DangerButton({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
    >
      {pending ? "Working…" : children}
    </button>
  );
}

const statusStyles: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  open: "bg-blue-100 text-blue-800",
  awaiting: "bg-amber-100 text-amber-800",
  settled: "bg-green-100 text-green-800",
  disputed: "bg-red-100 text-red-800",
  void: "bg-slate-100 text-slate-500",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusStyles[status] ?? statusStyles.void}`}
    >
      {status}
    </span>
  );
}
