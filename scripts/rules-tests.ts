// Run with: npx tsx scripts/rules-tests.ts
// Eastern lock times, safe redirects, player-facing errors, chat copy.
import { parseEastern } from "../lib/eastern";
import { safePath } from "../lib/safe-path";
import { UserError, dbError, errorText } from "../lib/user-error";
import { poolOpenText, poolRaceText, standingsText } from "../lib/chat-copy";

let passed = 0;
let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  if (got === want) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}: got ${String(got)}, want ${String(want)}`);
  }
}
const iso = (raw: string) => parseEastern(raw)?.toISOString() ?? null;

eq("Christmas 1 PM is EST", iso("2026-12-25T13:00"), "2026-12-25T18:00:00.000Z");
eq("October 1 PM is EDT", iso("2026-10-18T13:00"), "2026-10-18T17:00:00.000Z");
eq("day after fall back", iso("2026-11-02T20:15"), "2026-11-03T01:15:00.000Z");
eq("day after spring forward", iso("2027-03-15T12:00"), "2027-03-15T16:00:00.000Z");
eq("blank is refused", iso(""), null);
eq("Feb 30 is refused", iso("2026-02-30T12:00"), null);

eq("plain path", safePath("/groups/1/pickem/2?x=1"), "/groups/1/pickem/2?x=1");
for (const bad of ["@evil.com", "//evil.com", "/\\evil.com", ".evil.com", "https://evil.com", "", null]) {
  eq(`off-site refused: ${bad}`, safePath(bad), "/dashboard");
}

eq("player error survives", errorText({ digest: new UserError("Picks are locked.").digest }), "Picks are locked.");
eq("internal error stays hidden", errorText(new Error("relation does not exist"), "x"), "x");
eq("our own database message", dbError({ message: "Too late", code: "P0001" }) instanceof UserError, true);
eq("other database message", dbError({ message: "dup key", code: "23505" }) instanceof UserError, false);

eq(
  "rally text names the holdouts",
  poolOpenText({ pool: "Week 16", lock: "Sun 1:00 PM", inCount: 2, missing: ["Rory", "Dan"] }),
  "Week 16 locks Sun 1:00 PM ET. 2 in so far. Still waiting on: Rory, Dan."
);
eq(
  "tie reads right",
  poolRaceText({ pool: "Week 16", leaders: ["Rory", "Dan"], points: 9, over: true }),
  "Week 16 is final: Rory, Dan tie with 9 pts."
);
eq("standings skip zeroes", standingsText("Storm", [{ name: "A", points: 10 }, { name: "B", points: 0 }]), "Storm standings:\n1. A, 10 pts");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
