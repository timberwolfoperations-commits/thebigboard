// One sticker colour per group chat. This is how you tell whose game is
// whose now that every group shares one board. All of them carry navy text.
export const STICKERS = [
  "#ffd23f", // yellow
  "#8fd0ff", // sky
  "#8ee09c", // green
  "#ffa6c9", // pink
  "#ffb375", // orange
  "#cbb2ff", // lilac
  "#7fe3d6", // teal
  "#e3e08a", // lime
] as const;

const GUEST = "#e9edf6";

// Oldest group first, so joining a new chat never recolours the others.
export function groupColors(idsOldestFirst: string[]): Record<string, string> {
  return Object.fromEntries(idsOldestFirst.map((id, i) => [id, STICKERS[i % STICKERS.length]]));
}

export function colorOf(colors: Record<string, string>, groupId: string): string {
  return colors[groupId] ?? GUEST;
}
