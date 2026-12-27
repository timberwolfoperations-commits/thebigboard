// The picture that goes in the chat: 1080x1350, one sticker colour, the
// winner's name as big as it'll go. Rendered by next/og, so inline styles
// only. React is imported for the test harness (see og-card.tsx).
import React from "react";

export const RESULTS_SIZE = { width: 1080, height: 1350 };
const INK = "#16215c";
const SHOWN = 6;

export interface ResultRow {
  name: string;
  points: number;
}

export function resultsCard(input: {
  pool: string;
  chat: string | null;
  over: boolean;
  color: string;
  rows: ResultRow[]; // best first
}) {
  const { rows, over } = input;
  const top = rows[0]?.points ?? 0;
  const leaders = top > 0 ? rows.filter((r) => r.points === top) : [];
  const headline =
    leaders.length === 0
      ? "Nobody's on the board"
      : leaders.length > 3
        ? `${leaders.length}-way tie`
        : leaders.map((l) => l.name).join(" & ");
  const verb =
    leaders.length === 0 ? "" : over ? (leaders.length > 1 ? "tied for the win" : "won it") : leaders.length > 1 ? "are tied on top" : "is out in front";
  const size = headline.length > 34 ? 72 : headline.length > 20 ? 96 : headline.length > 12 ? 124 : 156;
  const place = (p: number) => rows.findIndex((r) => r.points === p) + 1;
  const last = rows[rows.length - 1];
  const loser =
    over && rows.length >= 4 && rows.filter((r) => r.points === last.points).length === 1 && last.points < top ? last : null;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: input.color,
        color: INK,
        padding: "72px 76px 64px",
        fontFamily: "Archivo",
        fontWeight: 600,
      }}
    >
      <div style={{ display: "flex", fontSize: 40 }}>{input.chat ? `${input.pool}, ${input.chat}` : input.pool}</div>
      <div style={{ display: "flex", marginTop: 36, fontSize: size, fontWeight: 800, lineHeight: 1, letterSpacing: -2 }}>
        {headline}
      </div>
      <div style={{ display: "flex", marginTop: 18, fontSize: 52 }}>{verb}</div>

      <div style={{ display: "flex", flexDirection: "column", marginTop: "auto" }}>
        {rows.slice(0, SHOWN).map((r, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              alignItems: "center",
              padding: "16px 0",
              borderTop: `4px solid ${INK}`,
              fontSize: 46,
            }}
          >
            <div style={{ display: "flex", width: 84, fontWeight: 800 }}>{place(r.points)}</div>
            <div style={{ display: "flex", flex: 1 }}>{r.name.length > 22 ? `${r.name.slice(0, 21)}…` : r.name}</div>
            <div style={{ display: "flex", fontWeight: 800 }}>{r.points}</div>
          </div>
        ))}
        <div style={{ display: "flex", borderTop: `4px solid ${INK}` }} />
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 36, fontSize: 36 }}>
        <div style={{ display: "flex", fontWeight: 800 }}>The Big Board</div>
        <div style={{ display: "flex" }}>
          {loser ? `Dead last: ${loser.name}` : rows.length > SHOWN ? `and ${rows.length - SHOWN} more` : ""}
        </div>
      </div>
    </div>
  );
}
