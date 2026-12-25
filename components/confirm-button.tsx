"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

// Submit button for actions with no undo: asks first, then shows progress.
export default function ConfirmButton({
  children,
  message,
  className,
}: {
  children: ReactNode;
  message: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
      className={
        className ??
        "rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
      }
    >
      {pending ? "Working…" : children}
    </button>
  );
}
