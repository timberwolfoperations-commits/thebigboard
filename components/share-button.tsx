"use client";

import { useState } from "react";

// Send something to the group chat. On a phone this opens the native share
// sheet (Messages, WhatsApp, …) with the message already written; anywhere
// else it copies the message and link, ready to paste.
export default function ShareButton({
  text,
  url,
  label = "Send to the chat",
  quiet = false,
}: {
  text: string;
  url: string;
  label?: string;
  quiet?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function share() {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (touch && typeof navigator.share === "function") {
      try {
        await navigator.share({ text, url });
        return;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return; // they closed the sheet
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }

  return (
    <button
      type="button"
      onClick={share}
      aria-live="polite"
      className={`shrink-0 rounded-full px-5 py-2.5 text-sm font-semibold transition ${
        quiet
          ? "border border-slate-300 bg-white text-slate-700 hover:border-slate-500"
          : "bg-accent text-white hover:bg-accent-deep"
      }`}
    >
      {state === "copied" ? "Copied. Paste it in the chat" : state === "failed" ? "Couldn't copy" : label}
    </button>
  );
}
