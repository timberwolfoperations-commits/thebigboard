"use client";

import Link from "next/link";
import { errorText } from "@/lib/user-error";

// Two very different things land here: a rule the player just ran into
// ("Picks are locked.") and a real failure. errorText only returns the
// first kind; everything else gets the generic line.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const message = errorText(error, "");
  return (
    <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
      <p className="font-display text-2xl font-bold uppercase tracking-wide">
        {message ? "Hold up" : "Something broke on our end"}
      </p>
      <p className="mt-1 text-sm text-slate-600">
        {message || "Your picks and points are safe. Try again in a minute."}
      </p>
      <div className="mt-4 flex justify-center gap-2">
        <button
          onClick={reset}
          className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-700"
        >
          {message ? "Go back" : "Try again"}
        </button>
        <Link
          href="/dashboard"
          className="rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:border-slate-500"
        >
          Home
        </Link>
      </div>
    </div>
  );
}
