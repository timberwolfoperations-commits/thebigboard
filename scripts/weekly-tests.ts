// Run with: npx tsx scripts/weekly-tests.ts
import { weeklyOffer, bestSource, chatWinners, readyForNext, weeklyName, weeklySlate } from "../lib/weekly-logic";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? `  ok  ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const g = (id: string, starts_at: string, week = 17) => ({ id, starts_at, week, season: 2026 });
const tue = new Date("2026-12-29T13:15:00Z");

eq("the whole next week, soonest first",
  weeklySlate([g("mon", "2027-01-05T01:15:00Z"), g("thu", "2027-01-01T01:15:00Z"), g("sun", "2027-01-03T18:00:00Z")], tue).map((x) => x.id),
  ["thu", "sun", "mon"]);
eq("not the week after", weeklySlate([g("a", "2027-01-03T18:00:00Z"), g("b", "2027-01-05T18:00:00Z", 18)], tue).map((x) => x.id), ["a"]);
eq("skips games already played", weeklySlate([g("old", "2026-12-28T18:00:00Z"), g("new", "2027-01-03T18:00:00Z")], tue).map((x) => x.id), ["new"]);
eq("nothing close enough", weeklySlate([g("sb", "2027-01-20T23:30:00Z")], tue), []);

const mnf = new Date("2026-12-29T01:15:00Z");
eq("not during Monday night", readyForNext(mnf, new Date("2026-12-29T04:00:00Z")), false);
eq("Tuesday morning", readyForNext(mnf, tue), true);
eq("a new season needs a person", readyForNext(mnf, new Date("2027-08-20T12:00:00Z")), false);

const k = new Date("2027-01-09T21:30:00Z");
eq("the first one", weeklyName({ previous: null, week: 17, firstKickoff: k }), "The Weekly, Week 17");
eq("next week", weeklyName({ previous: { name: "The Weekly, Week 17", week: 17 }, week: 18, firstKickoff: k }), "The Weekly, Week 18");
eq("into the playoffs", weeklyName({ previous: { name: "The Weekly, Week 18", week: 18 }, week: 1, firstKickoff: k }), "The Weekly, Playoffs Jan 9");
eq("still the playoffs", weeklyName({ previous: { name: "The Weekly, Playoffs Jan 9", week: 1 }, week: 2, firstKickoff: new Date("2027-01-16T21:30:00Z") }), "The Weekly, Playoffs Jan 16");

const m = (group_id: string, ...users: string[]) => users.map((user_id) => ({ group_id, user_id }));
const board = [{ user_id: "a", points: 9 }, { user_id: "b", points: 7 }, { user_id: "c", points: 7 }, { user_id: "d", points: 0 }, { user_id: "e", points: 0 }];
eq("each chat has its own winner", chatWinners(board, [...m("g1", "a", "b"), ...m("g2", "b", "d")]), [{ group_id: "g1", user_id: "a" }, { group_id: "g2", user_id: "b" }]);
eq("ties share a chat", chatWinners(board, m("g", "b", "c", "d")).length, 2);
eq("alone in a chat wins nothing", chatWinners(board, m("g", "a", "never-played")), []);
eq("all zeroes wins nothing", chatWinners(board, m("g", "d", "e")), []);

const s = (poolId: string, isWeekly: boolean, ...gameIds: string[]) => ({ poolId, name: poolId, isWeekly, gameIds });
const open = new Set(["1", "2", "3"]);
eq("The Weekly first", bestSource([s("big", false, "1", "2", "3"), s("wk", true, "1", "9")], open)?.poolId, "wk");
eq("counts only games it can fill", bestSource([s("wk", true, "1", "9")], open)?.count, 1);
eq("nothing in common", bestSource([s("wk", true, "9")], open), null);
eq("link hook with a prize", weeklyOffer({ is_weekly: true, description: "$10 prize" }), "Free pool, $10 prize");
eq("link hook without", weeklyOffer({ is_weekly: true, description: "" }), "Free pool, open to anyone");
eq("no hook on other pools", weeklyOffer({ description: "rules" }), null);
if (failed) process.exit(1);
console.log("all passed");
