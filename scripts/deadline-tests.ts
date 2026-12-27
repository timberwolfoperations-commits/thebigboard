// Run with: npx tsx scripts/deadline-tests.ts
import { poolDeadline } from "../lib/deadline";
import { poolOpenText } from "../lib/chat-copy";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? `  ok  ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const [sun1, sun4, mon] = ["2026-12-27T18:00:00.000Z", "2026-12-27T21:25:00.000Z", "2026-12-29T01:15:00.000Z"];
const at = (iso: string) => new Date(iso).getTime();
eq("before anything starts", poolDeadline(mon, [mon, sun4, sun1], at(sun1) - 1000), { at: sun1, kind: "first" });
eq("once Sunday is under way", poolDeadline(mon, [sun1, sun4, mon], at(sun1) + 1000), { at: sun4, kind: "next" });
eq("only the last one left", poolDeadline(mon, [sun1, sun4, mon], at(sun4) + 1000), { at: mon, kind: "pool" });
eq("pool that locks at first kickoff", poolDeadline(sun1, [sun1, sun4], at(sun1) - 1000), { at: sun1, kind: "pool" });
eq("no games", poolDeadline(sun1, [], 0), { at: sun1, kind: "pool" });
eq("chat text, rolling", poolOpenText({ pool: "The Weekly", lock: "Sun 1:00 PM", kind: "first", inCount: 0, missing: ["Dan"] }), "The Weekly: first game locks Sun 1:00 PM ET. Nobody's in yet. Still waiting on: Dan.");
eq("chat text, one lock", poolOpenText({ pool: "Bowls", lock: "Sun 1:00 PM", inCount: 2, missing: [] }), "Bowls locks Sun 1:00 PM ET. Everybody's in.");
if (failed) process.exit(1);
console.log("all passed");
