// OG card tests — run with: npx tsx scripts/og-card-tests.ts
// Covers lib/og-card.tsx, the shared 1200x630 preview image behind
// share links (pool / quiz / poker). Renders the card through
// next/og's ImageResponse (Satori) and checks it comes out a valid
// PNG at the right size. Satori is strict — a <div> with more than
// one child needs an explicit display:flex — so the render itself is
// the test: a layout slip fails here instead of on a shared link.

import { ImageResponse } from "next/og";
import { ogCard, OG_SIZE } from "../lib/og-card";

// ------------------------------------------------------------ harness

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(detail ? `${name} — ${detail}` : name);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function renderCard(title: string, subtitle: string) {
  const res = new ImageResponse(ogCard({ title, subtitle }), { ...OG_SIZE });
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf };
}

function isPng(buf: Buffer): boolean {
  return (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  );
}

function pngSize(buf: Buffer): { w: number; h: number } {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// ------------------------------------------------------------- the card

async function main() {
  const short = await renderCard("Turkey Bowl", "Test of Manhood · $100 cap · 5 players");
  check("short title renders a PNG", isPng(short.buf));
  check(
    "short title is 1200x630",
    pngSize(short.buf).w === 1200 && pngSize(short.buf).h === 630,
    `${pngSize(short.buf).w}x${pngSize(short.buf).h}`
  );
  check(
    "content-type is image/png",
    (short.res.headers.get("content-type") ?? "").startsWith("image/png")
  );

  const long = await renderCard(
    "Thanksgiving Showdown Championship Extravaganza",
    "Test of Manhood · $100 cap · 5 players"
  );
  check("long title renders a PNG", isPng(long.buf));
  check(
    "long title is 1200x630",
    pngSize(long.buf).w === 1200 && pngSize(long.buf).h === 630,
    `${pngSize(long.buf).w}x${pngSize(long.buf).h}`
  );

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    for (const f of failures) console.log(`FAIL  ${f}`);
    process.exit(1);
  }
}

main();
