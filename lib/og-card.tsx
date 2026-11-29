// Shared Open Graph card for share links (pool / quiz / poker).
// One restrained, on-brand 1200x630 image: dark slate, the B mark,
// the item name big, one quiet subtitle line. No emoji, no confetti —
// the brand is "James Bond, not slot machines".
// Rendered by each route's opengraph-image.tsx via next/og ImageResponse
// (Satori — inline styles only, no Tailwind classes here).
// The React import is for the classic JSX runtime (the test harness
// runs this file through tsx outside Next.js); Next.js itself uses the
// automatic runtime and ignores it.

import React from "react";

export const OG_SIZE = { width: 1200, height: 630 };

export function ogCard({ title, subtitle }: { title: string; subtitle: string }) {
  // Long names shrink so the card never overflows.
  const fontSize = title.length > 26 ? 54 : title.length > 18 ? 66 : 84;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        backgroundColor: "#0f172a",
        color: "#ffffff",
        padding: "60px 72px",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 56,
            height: 56,
            backgroundColor: "#ffffff",
            color: "#0f172a",
            fontSize: 36,
            fontWeight: 800,
          }}
        >
          B
        </div>
        <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: 4 }}>
          THE BIG BOARD
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            fontSize,
            fontWeight: 800,
            lineHeight: 1.05,
            textTransform: "uppercase",
            letterSpacing: 1,
          }}
        >
          {title}
        </div>
        <div style={{ marginTop: 20, fontSize: 30, color: "#94a3b8" }}>
          {subtitle}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 48, height: 6, backgroundColor: "#ea580c" }} />
        <div style={{ fontSize: 22, color: "#64748b", letterSpacing: 2 }}>
          FRIENDLY BETS, SETTLED PROPERLY
        </div>
      </div>
    </div>
  );
}
