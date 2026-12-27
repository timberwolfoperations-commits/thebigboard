// Run with: npx tsx scripts/pick-look-tests.ts
import { NFL, crowdLine, teamLook, teamNames, type SidePicks } from "../lib/pick-look";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? `  ok  ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

eq("all 32 teams", Object.keys(NFL).length, 32);
eq("every team's name is readable on its colour", Object.entries(NFL).filter(([, l]) => contrast(l.fill, l.text) < 4.5).map(([t]) => t), []);
eq("same letters, other sport: board colours", teamLook("MLB", "SF", false).fill, "#16215c");
eq("WAS is WSH", teamLook("nfl", "was", true), NFL.WSH);
eq("names from the label", teamNames("#4 Texas at Ohio State", "TEX", "OSU"), ["#4 Texas", "Ohio State"]);
eq("no label, use the letters", teamNames("Bowl game", "TEX", "OSU"), ["TEX", "OSU"]);

const s = (team: string, ...who: string[]): SidePicks => ({ team, names: who, who: who.map((n) => ({ name: n, me: n === "me" })) });
eq("nobody", crowdLine([]), null);
eq("alone", crowdLine([s("SF", "me"), s("ARI", "a", "b")]), "Only you had SF");
eq("someone else alone", crowdLine([s("SF", "Dan"), s("ARI", "me", "b", "c")]), "Only Dan had SF");
eq("a pair in a crowd, you first", crowdLine([s("SF", "Dan", "me"), s("ARI", "a", "b", "c", "d")]), "Only you and Dan had SF");
eq("a head count", crowdLine([s("PHI", "a", "b", "c", "d", "e", "f"), s("DAL", "me", "g", "h")]), "6 of 9 had PHI");
eq("unanimous", crowdLine([s("PHI", "me", "a", "b")]), "Everyone had PHI");
eq("one each", crowdLine([s("PHI", "me"), s("DAL", "a")]), "Split 1 and 1");
eq("one picker", crowdLine([s("PHI", "Dan")]), "Only Dan picked this");
if (failed) process.exit(1);
console.log("all passed");
