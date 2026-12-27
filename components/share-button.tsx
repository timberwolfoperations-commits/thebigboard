"use client";

import { useEffect, useRef, useState } from "react";

// Send something to the group chat. On a phone this opens the native share
// sheet (Messages, WhatsApp, …) with the message already written; anywhere
// else it copies the message and link, ready to paste.
//
// With imageUrl it sends a picture of the board too.
export default function ShareButton({
  text,
  url,
  imageUrl,
  label = "Send to the chat",
  quiet = false,
}: {
  text: string;
  url: string;
  imageUrl?: string;
  label?: string;
  quiet?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "picture" | "failed">("idle");
  const picture = useRef<Blob | null>(null);

  async function load(): Promise<Blob> {
    if (picture.current) return picture.current;
    const res = await fetch(imageUrl!);
    if (!res.ok) throw new Error("no picture");
    picture.current = await res.blob();
    return picture.current;
  }

  // Phones only open the share sheet right after a tap, so the picture has
  // to be here before the tap, not fetched because of it.
  useEffect(() => {
    if (imageUrl && window.matchMedia("(pointer: coarse)").matches) load().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl]);

  async function share() {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (touch && typeof navigator.share === "function") {
      const files = picture.current ? [new File([picture.current], "big-board.png", { type: "image/png" })] : [];
      const withPicture = files.length > 0 && navigator.canShare?.({ files });
      try {
        // Many chat apps drop a separate url when there's a file, so it
        // rides in the text.
        await navigator.share(withPicture ? { files, text: `${text}\n${url}` } : { text, url });
        return;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return; // they closed the sheet
      }
    }
    try {
      if (imageUrl && typeof ClipboardItem !== "undefined") {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "image/png": load(),
              "text/plain": new Blob([`${text}\n${url}`], { type: "text/plain" }),
            }),
          ]);
          setState("picture");
          setTimeout(() => setState("idle"), 2500);
          return;
        } catch {
          // No pictures on this clipboard; the words still work.
        }
      }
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
      className={`rounded-md px-5 py-2.5 text-sm font-semibold transition ${
        quiet
          ? "border border-slate-300 bg-white text-slate-700 hover:border-slate-500"
          : "bg-accent text-white hover:bg-accent-deep"
      }`}
    >
      {state === "copied"
        ? "Copied. Paste it in the chat"
        : state === "picture"
          ? "Picture copied. Paste it in the chat"
          : state === "failed"
            ? "Couldn't copy"
            : label}
    </button>
  );
}
