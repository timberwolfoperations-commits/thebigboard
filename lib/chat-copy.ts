// The messages the Share buttons drop into the group chat. Pure text, so
// they're easy to test and to reword. Never include anyone's actual picks.

function names(list: string[], max = 4): string {
  if (list.length <= max) return list.join(", ");
  return `${list.slice(0, max).join(", ")} and ${list.length - max} more`;
}

// Before the lock: who's in, who's holding out.
export function poolOpenText(input: {
  pool: string;
  lock: string;
  // When games lock one by one: is this the first of them, or the next?
  kind?: "first" | "next" | "pool";
  inCount: number;
  missing: string[];
}): string {
  const head =
    input.kind === "first" || input.kind === "next"
      ? `${input.pool}: ${input.kind} game locks ${input.lock} ET.`
      : `${input.pool} locks ${input.lock} ET.`;
  if (input.missing.length === 0) return `${head} Everybody's in.`;
  const count = input.inCount === 0 ? "Nobody's in yet." : `${input.inCount} in so far.`;
  return `${head} ${count} Still waiting on: ${names(input.missing)}.`;
}

// After the lock: the race, or the result.
export function poolRaceText(input: {
  pool: string;
  leaders: string[];
  points: number;
  over: boolean;
}): string {
  if (input.leaders.length === 0) return `${input.pool} is locked. Follow along:`;
  const who = names(input.leaders);
  const many = input.leaders.length > 1;
  if (input.over) return `${input.pool} is final: ${who} ${many ? "tie" : "wins"} with ${input.points} pts.`;
  return `${input.pool}: ${who} ${many ? "are tied on top" : "leads"} with ${input.points} pts.`;
}

export function standingsText(group: string, rows: { name: string; points: number }[]): string {
  const top = rows.filter((r) => r.points > 0).slice(0, 5);
  if (top.length === 0) return `${group}: nobody's on the board yet. First one to win something owns it.`;
  return [`${group} standings:`, ...top.map((r, i) => `${i + 1}. ${r.name}, ${r.points} pts`)].join("\n");
}
