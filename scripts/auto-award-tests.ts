// Run with: npx tsx scripts/auto-award-tests.ts
import { settleVerdict, type SettleGame } from "../lib/auto-award-logic";

let failed = 0;
const eq = (name: string, got: string, want: string) => {
  if (got !== want) failed++;
  console.log(got === want ? `  ok  ${name}` : `FAIL  ${name}: got ${got}, want ${want}`);
};
const game = (over: Partial<SettleGame> = {}): SettleGame => ({
  status: "final", starts_at: "2027-01-03T18:00:00Z", home_score: 20, away_score: 17, ...over,
});
const run = (over: Partial<Parameters<typeof settleVerdict>[0]> = {}) =>
  settleVerdict({ games: [game()], now: new Date("2027-01-04T06:00:00Z"), entries: 4, topPoints: 9, missingStats: [], ...over }).state;

eq("all final, stats settled", run(), "award");
eq("a game still going", run({ games: [game(), game({ status: "in_progress" })] }), "wait");
eq("no games linked", run({ games: [] }), "wait");
eq("too soon after kickoff", run({ now: new Date("2027-01-03T22:59:00Z") }), "wait");
eq("right at five hours", run({ now: new Date("2027-01-03T23:00:00Z") }), "award");
eq("the latest game sets the clock", run({ games: [game(), game({ starts_at: "2027-01-04T03:00:00Z" })] }), "wait");
eq("weeks old is left alone", run({ now: new Date("2027-02-03T18:00:00Z") }), "wait");
eq("postponed shows as final 0-0", run({ games: [game({ home_score: 0, away_score: 0 })] }), "hold");
eq("a shutout is a real score", run({ games: [game({ away_score: 0 })] }), "award");
eq("nobody entered", run({ entries: 0, topPoints: 0 }), "hold");
eq("drafted player has no stats", run({ missingStats: ["Aaron Jones Sr."] }), "hold");
eq("nobody scored", run({ topPoints: 0 }), "hold");
if (failed) process.exit(1);
console.log("all passed");
