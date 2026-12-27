// How a pick'em game looks: team colours, and the one-line story of who
// picked what. No logos, just colours, stripes and names.
// Pure functions, tested in scripts/pick-look-tests.ts.

export interface TeamLook {
  fill: string; // the side, once it's your pick
  stripe: string; // the second jersey stripe
  text: string; // readable on fill
}

const W = "#ffffff";
const look = (fill: string, stripe: string, text = W): TeamLook => ({ fill, stripe, text });

// ESPN's abbreviations, which is what the sync stores.
export const NFL: Record<string, TeamLook> = {
  ARI: look("#97233f", "#ffb612"),
  ATL: look("#a71930", "#111111"),
  BAL: look("#241773", "#9e7c0c"),
  BUF: look("#00338d", "#e31837"),
  CAR: look("#101820", "#0085ca"),
  CHI: look("#0b162a", "#e64100"),
  CIN: look("#fb4f14", "#111111", "#111111"),
  CLE: look("#311d00", "#ff3c00"),
  DAL: look("#041e42", "#869397"),
  DEN: look("#fb4f14", "#002244", "#001a38"),
  DET: look("#0072b8", "#b0b7bc"),
  GB: look("#203731", "#ffb612"),
  HOU: look("#03202f", "#c8102e"),
  IND: look("#002c5f", "#a2aaad"),
  JAX: look("#006778", "#d7a22a"),
  KC: look("#c8102e", "#ffb81c"),
  LAC: look("#0073b8", "#ffc20e"),
  LAR: look("#003594", "#ffd100"),
  LV: look("#101010", "#a5acaf"),
  MIA: look("#00767d", "#fc4c02"),
  MIN: look("#4f2683", "#ffc62f"),
  NE: look("#002244", "#c60c30"),
  NO: look("#d3bc8d", "#101820", "#101820"),
  NYG: look("#0b2265", "#a71930"),
  NYJ: look("#115740", "#a2aaad"),
  PHI: look("#004c54", "#a5acaf"),
  PIT: look("#ffb612", "#101820", "#101820"),
  SEA: look("#002244", "#69be28"),
  SF: look("#aa0000", "#b3995d"),
  TB: look("#b20a0a", "#34302b"),
  TEN: look("#0c2340", "#4b92db"),
  WSH: look("#5a1414", "#ffb612"),
};
const ALIAS: Record<string, string> = { WAS: "WSH", JAC: "JAX", LA: "LAR", OAK: "LV" };

// Every other sport wears the board's own colours: navy on the road, red
// at home.
const AWAY = look("#16215c", "#d3163a");
const HOME = look("#d3163a", "#16215c");

export function teamLook(sport: string | null | undefined, team: string, isHome: boolean): TeamLook {
  const t = team.toUpperCase();
  const nfl = String(sport ?? "").toUpperCase() === "NFL" ? NFL[ALIAS[t] ?? t] : undefined;
  return nfl ?? (isHome ? HOME : AWAY);
}

// "Packers at Bears" is how every sync writes a label.
export function teamNames(label: string, away: string, home: string): [string, string] {
  const i = label.indexOf(" at ");
  return i > 0 ? [label.slice(0, i), label.slice(i + 4)] : [away, home];
}

export interface SidePicks {
  team: string;
  names: string[]; // as listed, ranks and all
  who: { name: string; me: boolean }[];
}

// The most interesting true thing about how a game was picked. Going it
// alone beats a head count.
export function crowdLine(sides: SidePicks[]): string | null {
  const all = sides.filter((s) => s.who.length > 0);
  const total = all.reduce((n, s) => n + s.who.length, 0);
  if (total === 0) return null;
  const people = (s: SidePicks) =>
    [...s.who]
      .sort((a, b) => Number(b.me) - Number(a.me))
      .map((w) => (w.me ? "you" : w.name))
      .join(" and ");
  if (total === 1) return `Only ${people(all[0])} picked this`;
  if (all.length === 1) return total === 2 ? `Both had ${all[0].team}` : `Everyone had ${all[0].team}`;

  const [big, small] = [...all].sort((a, b) => b.who.length - a.who.length);
  if (big.who.length === small.who.length) return `Split ${big.who.length} and ${small.who.length}`;
  if (small.who.length === 1 || (small.who.length === 2 && total >= 6)) return `Only ${people(small)} had ${small.team}`;
  return `${big.who.length} of ${total} had ${big.team}`;
}
