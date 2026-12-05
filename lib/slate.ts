import { createClient } from "@/lib/supabase/server";

export interface SlateGame {
  id: string;
  label: string;
  starts_at: string;
  week: number | null;
  season: number | null;
  defaultChecked: boolean;
  // Current DraftKings line from the feed, favorite-first ("MIA -19.5",
  // "EVEN" for a pick'em) — null until the book posts one. The creation
  // form shows it next to games in an against-the-spread pool; the pool
  // itself snapshots the number at creation and never re-reads this.
  line: string | null;
}

// games.spread is the HOME team's number (negative = home favored).
// Render the favorite with its line, the way ESPN's details string does.
export function slateLineLabel(
  homeTeam: string | null,
  awayTeam: string | null,
  spread: unknown
): string | null {
  const s = spread == null ? null : Number(spread);
  if (s == null || !Number.isFinite(s)) return null;
  if (s === 0) return "EVEN";
  const fav = s < 0 ? homeTeam : awayTeam;
  if (!fav) return null;
  return `${String(fav).toUpperCase()} -${Math.abs(s)}`;
}

// Upcoming NFL slate for pool-creation checklists: games kicking off in the
// next 8 days. Sunday games come checked by default; Thursday/Monday games
// are listed unchecked so the commish can add them. If the table is empty
// (first run), sync from ESPN once before rendering.
export async function loadSlateGames(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<SlateGame[]> {
  const now = new Date();
  const horizon = new Date(now.getTime() + 8 * 24 * 3600 * 1000);

  async function read() {
    const { data } = await supabase
      .from("games")
      .select("id, label, starts_at, week, season, home_team, away_team, spread")
      .eq("sport", "NFL")
      .gte("starts_at", now.toISOString())
      .lt("starts_at", horizon.toISOString())
      .order("starts_at", { ascending: true });
    return (data ?? []) as {
      id: string;
      label: string;
      starts_at: string;
      week: number | null;
      season: number | null;
      home_team: string | null;
      away_team: string | null;
      spread: number | null;
    }[];
  }

  let games = await read();
  if (games.length === 0) {
    try {
      const { syncNfl } = await import("@/lib/nfl-sync");
      await syncNfl();
      games = await read();
    } catch {
      // ESPN hiccup — the form still works, just without the checklist.
    }
  }

  return games.map((g) => ({
    id: g.id,
    label: g.label,
    starts_at: g.starts_at,
    week: g.week,
    season: g.season,
    line: slateLineLabel(g.home_team, g.away_team, g.spread),
    defaultChecked:
      new Date(g.starts_at).toLocaleString("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
      }) === "Sun",
  }));
}

// MLB slate for Showdown pool creation: games from the last 2 days through
// the next 3 (postseason-friendly window). The next upcoming game comes
// checked by default — the commish checks any other games the pool covers.
// Same empty-table fallback as the NFL loader: sync once from ESPN.
export async function loadMlbSlateGames(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<SlateGame[]> {
  const now = new Date();
  const from = new Date(now.getTime() - 2 * 24 * 3600 * 1000);
  const to = new Date(now.getTime() + 3 * 24 * 3600 * 1000);

  async function read() {
    const { data } = await supabase
      .from("games")
      .select("id, label, starts_at, season, home_team, away_team, spread")
      .eq("sport", "MLB")
      .gte("starts_at", from.toISOString())
      .lt("starts_at", to.toISOString())
      .order("starts_at", { ascending: true });
    return (data ?? []) as {
      id: string;
      label: string;
      starts_at: string;
      season: number | null;
      home_team: string | null;
      away_team: string | null;
      spread: number | null;
    }[];
  }

  let games = await read();
  if (games.length === 0) {
    try {
      const { syncMlb } = await import("@/lib/mlb-sync");
      await syncMlb();
      games = await read();
    } catch {
      // ESPN hiccup — the form still works, just without the checklist.
    }
  }

  const nextUp = games.find((g) => new Date(g.starts_at).getTime() >= now.getTime());
  return games.map((g) => ({
    id: g.id,
    label: g.label,
    starts_at: g.starts_at,
    week: null,
    season: g.season,
    line: slateLineLabel(g.home_team, g.away_team, g.spread),
    defaultChecked: nextUp != null && g.id === nextUp.id,
  }));
}

// CFB slate for pick'em pool creation: top-25 games (at least one ranked
// team) kicking off in the next 4 days — covers Saturday plus any weekday
// ranked matchups. All come checked by default: the slate IS the top 25.
// Same empty-table fallback as the other loaders: sync once from ESPN.
//
// Championship week / bowl season exception: when fewer than 5 ranked
// games fall in the window (a Top 5 Confidence pool needs at least 5),
// widen to every CFB game in the window. The sync upserts all games and
// only flags is_top25, so the unranked title games are already in the
// table — this just stops filtering them out. On those weeks the whole
// slate is a handful of title games, so it doesn't flood the checklist;
// normal weeks keep the top-25 slate unchanged.
export async function loadCfbSlateGames(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<SlateGame[]> {
  const now = new Date();
  const horizon = new Date(now.getTime() + 4 * 24 * 3600 * 1000);

  async function read(top25Only: boolean) {
    let query = supabase
      .from("games")
      .select("id, label, starts_at, week, season, home_team, away_team, spread")
      .eq("sport", "CFB")
      .gte("starts_at", now.toISOString())
      .lt("starts_at", horizon.toISOString());
    if (top25Only) query = query.eq("is_top25", true);
    const { data } = await query.order("starts_at", { ascending: true });
    return (data ?? []) as {
      id: string;
      label: string;
      starts_at: string;
      week: number | null;
      season: number | null;
      home_team: string | null;
      away_team: string | null;
      spread: number | null;
    }[];
  }

  let games = await read(true);
  if (games.length === 0) {
    try {
      const { syncCfb } = await import("@/lib/cfb-sync");
      await syncCfb();
      games = await read(true);
    } catch {
      // ESPN hiccup — the form still works, just without the checklist.
    }
  }
  if (games.length < 5) {
    let all = await read(false);
    if (all.length < 5) {
      // Unranked title games may not be in the table yet (older syncs
      // only fetched ranked games) — sync once and re-read.
      try {
        const { syncCfb } = await import("@/lib/cfb-sync");
        await syncCfb();
        all = await read(false);
      } catch {
        // ESPN hiccup — fall through with whatever is in the table.
      }
    }
    if (all.length > games.length) games = all;
  }

  return games.map((g) => ({
    id: g.id,
    label: g.label,
    starts_at: g.starts_at,
    week: g.week,
    season: g.season,
    line: slateLineLabel(g.home_team, g.away_team, g.spread),
    defaultChecked: true,
  }));
}

// CBB slate for Top 5 Confidence pool creation: TOP GAMES ONLY — at
// least one ranked team (is_top25) OR both teams in a power conference
// (is_power_conf), kicking off in the next 4 days. All come checked by
// default: the slate IS the top games, and a confidence player picks any
// 5 of them. Same empty-table fallback as the other loaders: sync once
// from ESPN.
//
// Unlike the other loaders, a failed fallback sync is SURFACED, not
// swallowed: the form shows the reason, so a broken feed can't
// masquerade as an empty week (Michael hit exactly that — a bare "no
// games" line while the sync was failing). syncError is non-null only
// when the sync threw; a successful sync with genuinely no top games
// scheduled still returns syncError: null. The page always renders.
export interface CbbSlateResult {
  games: SlateGame[];
  syncError: string | null;
}

export async function loadCbbSlateGames(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<CbbSlateResult> {
  const now = new Date();
  const horizon = new Date(now.getTime() + 4 * 24 * 3600 * 1000);

  async function read() {
    const { data } = await supabase
      .from("games")
      .select("id, label, starts_at, week, season, home_team, away_team, spread")
      .eq("sport", "CBB")
      .or("is_top25.eq.true,is_power_conf.eq.true")
      .gte("starts_at", now.toISOString())
      .lt("starts_at", horizon.toISOString())
      .order("starts_at", { ascending: true });
    return (data ?? []) as {
      id: string;
      label: string;
      starts_at: string;
      week: number | null;
      season: number | null;
      home_team: string | null;
      away_team: string | null;
      spread: number | null;
    }[];
  }

  let games = await read();
  let syncError: string | null = null;
  if (games.length === 0) {
    try {
      const { syncCbb } = await import("@/lib/cbb-sync");
      await syncCbb();
      games = await read();
    } catch (e) {
      // Kept period-free: the form renders "{syncError}. Try reloading…".
      syncError =
        e instanceof Error ? e.message.replace(/[.\s]+$/, "") : "The scores feed didn't answer";
      console.error("CBB slate sync failed (pool creation):", e);
    }
  }

  return {
    games: games.map((g) => ({
      id: g.id,
      label: g.label,
      starts_at: g.starts_at,
      week: g.week,
      season: g.season,
      line: slateLineLabel(g.home_team, g.away_team, g.spread),
      defaultChecked: true,
    })),
    syncError,
  };
}
