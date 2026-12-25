import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { computePickemLeaderboard } from "@/lib/pickem-scoring";
import { computeSurvivorState } from "@/lib/survivor";
import { computeEntryScores } from "@/lib/pool-scoring";
import { loadHostNames, loadMyGuestPoolIds, loadOpenPoolDiscovery } from "@/lib/open-pools";
import { createServiceClient } from "@/lib/supabase/service";
import { listMyPokerTurns } from "@/lib/poker/server";
import { loadFinishedPoolIds } from "@/lib/finished-pools";
import { Card, SectionTitle } from "@/components/ui";
import HappeningPoolCard from "@/components/happening-pool-card";
import SetupBanner from "@/components/setup-banner";
import OpenPoolCard from "@/components/open-pool-card";

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Honest freshness label for the live scores view — the sync runs every
// 15 minutes, so the UI says "updated N min ago" instead of implying
// real-time scores.
function syncedAgoLabel(iso: string | null): string | null {
  if (!iso) return null;
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "updated just now";
  if (mins === 1) return "updated 1 min ago";
  return `updated ${mins} min ago`;
}

function kickoffLabel(iso: string | null): string {
  if (!iso) return "";
  return (
    new Date(iso).toLocaleString("en-US", {
      timeZone: ET,
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }) + " ET"
  );
}

interface LiveGame {
  id: string;
  label: string;
  home_team: string | null;
  away_team: string | null;
  starts_at: string | null;
  status: string;
  home_score: number | null;
  away_score: number | null;
  period: number | null;
  clock: string | null;
  sport: string | null;
  // Swing game: the viewer's pick disagrees with at least one other
  // entrant — these are the games that decide the standings.
  swing: boolean;
  splitLine: string | null;
}

interface LivePoolData {
  games: LiveGame[];
  pickByGame: Map<string, string>;
  syncedAgo: string | null;
  finalCount: number;
}

const ET = "America/New_York";

// Compact lock label, always in ET to match the pool page's convention:
// "Locks 8:00 PM ET" today, "Locks Sat 8:00 PM ET" this week,
// "Locks Oct 24 ET" beyond that. (Server renders in UTC — never format
// a time without timeZone: ET.)
function lockLabel(iso: string) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET });
  const dayKey = (x: Date) =>
    x.toLocaleDateString("en-US", { timeZone: ET, year: "numeric", month: "numeric", day: "numeric" });
  if (dayKey(d) === dayKey(new Date())) return `Locks ${time} ET`;
  const diffDays = Math.round((d.getTime() - Date.now()) / 86400000);
  if (diffDays >= 0 && diffDays < 7) {
    return `Locks ${d.toLocaleDateString("en-US", { weekday: "short", timeZone: ET })} ${time} ET`;
  }
  return `Locks ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: ET })} ET`;
}

function variantPill(kind: string, variant?: string) {
  if (variant === "over_under") {
    return (
      <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
        over/under
      </span>
    );
  }
  if (kind === "pickem") {
    return (
      <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
        pick&rsquo;em
      </span>
    );
  }
  return (
    <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
      roster
    </span>
  );
}

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  const userId = user.id;

  const { group: groupFilter } = await searchParams;

  const { data: memberships } = await supabase
    .from("group_members")
    .select("role, groups(id, name)")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false });

  const groups = ((memberships ?? []) as any[])
    .map((m) => ({ ...(m.groups as any), role: m.role }))
    .filter((g) => g.id);
  const groupIds = groups.map((g) => g.id);
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const visibleGroupIds =
    groupFilter && groupIds.includes(groupFilter) ? [groupFilter] : groupIds;

  // ---- open pools (discovery + my guest seats) ------------------------------
  // Unjoined public pools surface ONLY as discovery cards further down —
  // never in Needs your action. Pools I've joined as a guest are unioned
  // into the member pool lists below, so every downstream section
  // (needs-action, happening, settled) treats them exactly like member
  // pools.
  const openPoolCards = await loadOpenPoolDiscovery(supabase, user.id, groupIds);
  const myGuests = groupFilter
    ? { pickem: new Set<string>(), survivor: new Set<string>() }
    : await loadMyGuestPoolIds(supabase, user.id);

  // ---- pools across visible groups -----------------------------------------
  // The three pool lists are independent (all keyed on the visible
  // groups) — one parallel batch instead of three serial round trips.
  const [{ data: rosterPools }, { data: pickemPools }, { data: survivorPools }] =
    groupIds.length
      ? await Promise.all([
          supabase
            .from("pools")
            .select("id, name, group_id, lock_at, winner_user_id, winner_points, created_by")
            .in("group_id", visibleGroupIds)
            .order("lock_at", { ascending: false }),
          supabase
            .from("pickem_pools")
            .select("id, name, variant, group_id, lock_at, winner_user_id, winner_points, scratched, created_by")
            .in("group_id", visibleGroupIds)
            .order("lock_at", { ascending: false }),
          supabase
            .from("survivor_pools")
            .select("id, name, group_id, season, start_week, created_by")
            .in("group_id", visibleGroupIds)
            .order("created_at", { ascending: false }),
        ])
      : [{ data: [] as any[] }, { data: [] as any[] }, { data: [] as any[] }];

  const rosterList = (rosterPools ?? []) as any[];
  const pickemList = (pickemPools ?? []) as any[];
  const guestPickemIds = [...myGuests.pickem].filter(
    (pid) => !pickemList.some((p) => p.id === pid)
  );
  if (guestPickemIds.length) {
    const { data: guestPickemPools } = await supabase
      .from("pickem_pools")
      .select("id, name, variant, group_id, lock_at, winner_user_id, winner_points, scratched, created_by")
      .in("id", guestPickemIds);
    pickemList.push(...((guestPickemPools ?? []) as any[]));
  }
  const rosterIds = rosterList.map((p) => p.id);
  const pickemIds = pickemList.map((p) => p.id);
  const now = Date.now();

  // ---- survivor pools -------------------------------------------------------
  const survivorList = (survivorPools ?? []) as any[];
  const guestSurvivorIds = [...myGuests.survivor].filter(
    (pid) => !survivorList.some((p) => p.id === pid)
  );
  if (guestSurvivorIds.length) {
    const { data: guestSurvivorPools } = await supabase
      .from("survivor_pools")
      .select("id, name, group_id, season, start_week, created_by")
      .in("id", guestSurvivorIds);
    survivorList.push(...((guestSurvivorPools ?? []) as any[]));
  }
  // Host group names for guest pools — the groups row itself is
  // members-only (it carries the invite token), so names come from the
  // open_pool_hosts view.
  const joinedGuestPoolIds = [...guestPickemIds, ...guestSurvivorIds];
  if (joinedGuestPoolIds.length) {
    const hostNames = await loadHostNames(supabase, joinedGuestPoolIds);
    for (const p of [...pickemList, ...survivorList]) {
      const host = hostNames.get(p.id);
      if (host && !groupName.has(p.group_id)) groupName.set(p.group_id, host);
    }
  }
  // Survivor states are independent per pool — compute them in parallel
  // instead of one full state build at a time.
  const survivorStates = new Map<string, Awaited<ReturnType<typeof computeSurvivorState>>>();
  const computedStates = await Promise.all(
    survivorList.map((p) => computeSurvivorState(supabase, p))
  );
  survivorList.forEach((p, i) => survivorStates.set(p.id, computedStates[i]));

  const settledRoster = rosterList.filter((p) => p.winner_user_id);
  const liveRoster = rosterList.filter((p) => !p.winner_user_id);
  const settledPickem = pickemList.filter((p) => p.winner_user_id || p.scratched);
  const livePickem = pickemList.filter((p) => !p.winner_user_id && !p.scratched);

  // ---- my entries / picks, bets, poker turns --------------------------------
  // Everything in this batch is independent once the pool lists are
  // known (each keys off the user id, the visible groups, or the pool
  // id lists), so it runs as one parallel stage instead of eight serial
  // round trips. The participant lookups that need the bet lists follow
  // in a second batch.
  const openOverUnderIds = livePickem
    .filter((p) => p.variant === "over_under" && new Date(p.lock_at).getTime() > now)
    .map((p) => p.id);
  const [
    { data: myEntries },
    { data: myPicks },
    { data: myPropPicks },
    { data: propLines },
    { data: bets },
    { data: openBets },
    pokerTurnsRaw,
  ] = await Promise.all([
    rosterIds.length
      ? supabase.from("pool_entries").select("pool_id").eq("user_id", user.id).in("pool_id", rosterIds)
      : Promise.resolve({ data: [] as any[] }),
    pickemIds.length
      ? supabase.from("pickem_picks").select("pool_id").eq("user_id", user.id).in("pool_id", pickemIds)
      : Promise.resolve({ data: [] as any[] }),
    pickemIds.length
      ? supabase.from("pickem_prop_picks").select("pool_id, line_id").eq("user_id", user.id).in("pool_id", pickemIds)
      : Promise.resolve({ data: [] as any[] }),
    openOverUnderIds.length
      ? supabase.from("pickem_lines").select("id, pool_id").in("pool_id", openOverUnderIds)
      : Promise.resolve({ data: [] as any[] }),
    groupIds.length
      ? supabase
          .from("bets")
          .select("id, title, group_id, status, points")
          .in("group_id", visibleGroupIds)
          .eq("status", "pending")
      : Promise.resolve({ data: [] as any[] }),
    groupIds.length
      ? supabase
          .from("bets")
          .select("id, title, group_id, status, points, lock_at")
          .in("group_id", visibleGroupIds)
          .in("status", ["pending", "open", "awaiting"])
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as any[] }),
    // Poker tables where I'm on the clock — determined server-side
    // through the poker server module (service client reads the engine
    // state; all that reaches this page is table, hand number, and
    // deadline — never a card).
    groupIds.length
      ? listMyPokerTurns(createServiceClient(), user.id)
      : Promise.resolve([] as Awaited<ReturnType<typeof listMyPokerTurns>>),
  ]);
  const enteredRoster = new Set(((myEntries ?? []) as any[]).map((e) => e.pool_id));
  const pickedStandard = new Set(((myPicks ?? []) as any[]).map((p) => p.pool_id));
  const propPickCount = new Map<string, number>();
  for (const p of (myPropPicks ?? []) as any[]) {
    propPickCount.set(p.pool_id, (propPickCount.get(p.pool_id) ?? 0) + 1);
  }
  const lineCount = new Map<string, number>();
  for (const l of (propLines ?? []) as any[]) {
    lineCount.set(l.pool_id, (lineCount.get(l.pool_id) ?? 0) + 1);
  }

  // ---- pending bets waiting on me --------------------------------------------
  const pendingBets = (bets ?? []) as any[];
  // ---- open side bets (visible on the dashboard, not just the group page) --
  // Includes pending bets (invites still out) so nothing live is invisible.
  const openBetList = ((openBets ?? []) as any[]).sort((a, b) =>
    a.status === "pending" && b.status !== "pending"
      ? -1
      : b.status === "pending" && a.status !== "pending"
        ? 1
        : 0
  );
  const [{ data: betParts }, { data: openParts }] = await Promise.all([
    pendingBets.length
      ? supabase
          .from("bet_participants")
          .select("bet_id, accepted")
          .eq("user_id", user.id)
          .in("bet_id", pendingBets.map((b) => b.id))
      : Promise.resolve({ data: [] as any[] }),
    openBetList.length
      ? supabase
          .from("bet_participants")
          .select("bet_id, accepted")
          .in(
            "bet_id",
            openBetList.map((b: any) => b.id)
          )
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const waitingBetIds = new Set(
    ((betParts ?? []) as any[]).filter((p) => !p.accepted).map((p) => p.bet_id)
  );
  const myPendingBets = pendingBets.filter((b) => waitingBetIds.has(b.id));
  const betWaitingCount = new Map<string, number>();
  for (const p of (openParts ?? []) as any[]) {
    if (!p.accepted) betWaitingCount.set(p.bet_id, (betWaitingCount.get(p.bet_id) ?? 0) + 1);
  }

  // A live 8h/4h poker clock is the most urgent thing on the board, so
  // these lead the action list in the panel below.
  const pokerTurns = pokerTurnsRaw.filter((t) => visibleGroupIds.includes(t.groupId));

  // ---- action items ------------------------------------------------------------
  type Action = { href: string; title: string; group: string; cta: string; detail: string };
  const actions: Action[] = [];
  for (const t of pokerTurns.slice(0, 3)) {
    actions.push({
      href: `/groups/${t.groupId}/poker/${t.tableId}`,
      title: t.tableName,
      group: groupName.get(t.groupId) ?? "",
      cta: "Your move",
      detail: t.deadlineAt
        ? `Hand ${t.handNo} · move by ${kickoffLabel(t.deadlineAt)}`
        : `Hand ${t.handNo} · you're on the clock`,
    });
  }
  for (const p of liveRoster) {
    if (new Date(p.lock_at).getTime() > now && !enteredRoster.has(p.id)) {
      actions.push({
        href: `/groups/${p.group_id}/pools/${p.id}`,
        title: p.name,
        group: groupName.get(p.group_id) ?? "",
        cta: "Enter pool",
        detail: lockLabel(p.lock_at),
      });
    }
  }
  for (const p of livePickem) {
    if (new Date(p.lock_at).getTime() <= now) continue;
    const picked =
      p.variant === "over_under"
        ? (propPickCount.get(p.id) ?? 0)
        : pickedStandard.has(p.id)
          ? 1
          : 0;
    const total = p.variant === "over_under" ? (lineCount.get(p.id) ?? 0) : 1;
    if (picked < total) {
      actions.push({
        href: `/groups/${p.group_id}/pickem/${p.id}`,
        title: p.name,
        group: groupName.get(p.group_id) ?? "",
        cta: picked > 0 ? "Finish picks" : "Make your picks",
        detail: `${picked}/${total} picked · ${lockLabel(p.lock_at)}`,
      });
    }
  }
  for (const b of myPendingBets) {
    actions.push({
      href: `/groups/${b.group_id}/bets/${b.id}`,
      title: b.title,
      group: groupName.get(b.group_id) ?? "",
      cta: "Respond",
      detail: `${b.points} pts on the line`,
    });
  }
  for (const p of survivorList) {
    const st = survivorStates.get(p.id);
    if (!st || st.decided || st.currentWeek === null) continue;
    const mine = st.entries.find((e) => e.user_id === user.id);
    if (!mine) {
      if (st.firstKickoff && new Date(st.firstKickoff).getTime() > now) {
        actions.push({
          href: `/groups/${p.group_id}/survivor/${p.id}`,
          title: p.name,
          group: groupName.get(p.group_id) ?? "",
          cta: "Join survivor",
          detail: `Starts Week ${p.start_week} · ${st.entries.length} in`,
        });
      }
      continue;
    }
    if (mine.alive && !mine.picks.has(st.currentWeek)) {
      actions.push({
        href: `/groups/${p.group_id}/survivor/${p.id}`,
        title: p.name,
        group: groupName.get(p.group_id) ?? "",
        cta: "Make your pick",
        detail: `Week ${st.currentWeek} survivor pick due · ${st.aliveCount} alive`,
      });
    }
  }

  // ---- standings for live (locked) pools ---------------------------------------
  // Roster-pool standing, with modifiers applied — the same modified total
  // the pool page shows, so the dashboard rank never disagrees with it.
  async function rosterStanding(poolId: string) {
    const { entries } = await computeEntryScores(supabase, poolId);
    if (entries.length === 0) return null;
    const idx = entries.findIndex((r: any) => r.userId === userId);
    return {
      rank: idx >= 0 ? idx + 1 : null,
      points: idx >= 0 ? entries[idx].total : null,
      count: entries.length,
    };
  }

  async function pickemStanding(poolId: string) {
    const board = await computePickemLeaderboard(supabase, poolId);
    if (board.length === 0) return null;
    const idx = board.findIndex((r: any) => r.user_id === userId);
    return {
      rank: idx >= 0 ? idx + 1 : null,
      points: idx >= 0 ? (board[idx] as any).points : null,
      count: board.length,
    };
  }

  // Per-game rows for the live dashboard view: linked games plus the
  // viewer's picks, with the sync watermark for honest freshness.
  // Used for locked standard pick'em pools, and for unlocked ones once
  // their first game has kicked off.
  async function pickemLiveGames(poolId: string): Promise<LivePoolData | null> {
    const { data: links } = await supabase
      .from("pickem_pool_games")
      .select("game_id")
      .eq("pool_id", poolId);
    const gameIds = ((links ?? []) as any[]).map((l: any) => l.game_id);
    if (gameIds.length === 0) return null;
    // Games, my picks, and everyone's picks all key off the link ids /
    // pool id — one batch instead of three serial fetches.
    const [{ data: games }, { data: picks }, { data: allPicks }] = await Promise.all([
      supabase
        .from("games")
        .select(
          "id, label, home_team, away_team, starts_at, status, home_score, away_score, period, clock, sport"
        )
        .in("id", gameIds),
      supabase
        .from("pickem_picks")
        .select("game_id, picked_team")
        .eq("pool_id", poolId)
        .eq("user_id", userId),
      supabase.from("pickem_picks").select("game_id, picked_team").eq("pool_id", poolId),
    ]);
    const gameList = ((games ?? []) as any[]) as LiveGame[];
    if (gameList.length === 0) return null;
    const pickByGame = new Map(
      ((picks ?? []) as any[]).map((p: any) => [p.game_id, String(p.picked_team ?? "").toUpperCase()])
    );
    // Everyone's picks per game — powers the swing-game tag. A game is a
    // swing for the viewer when their pick disagrees with at least one
    // other entrant.
    const splitByGame = new Map<string, Map<string, number>>();
    for (const p of (allPicks ?? []) as any[]) {
      const team = String(p.picked_team ?? "").toUpperCase();
      if (!team) continue;
      if (!splitByGame.has(p.game_id)) splitByGame.set(p.game_id, new Map());
      const m = splitByGame.get(p.game_id)!;
      m.set(team, (m.get(team) ?? 0) + 1);
    }
    for (const g of gameList) {
      const myPick = pickByGame.get(g.id);
      const counts = splitByGame.get(g.id);
      const entries = [...(counts ?? new Map<string, number>()).entries()].map(([team, count]) => ({
        team,
        count,
      }));
      const myCount = myPick ? counts?.get(myPick) ?? 0 : 0;
      const total = entries.reduce((a, e) => a + e.count, 0);
      const swing = !!myPick && total - myCount > 0;
      (g as any).swing = swing;
      if (swing) {
        const other = entries.find((e) => e.team !== myPick);
        (g as any).splitLine = other ? `${myCount} on ${myPick}, ${other.count} on ${other.team}` : null;
      } else {
        (g as any).splitLine = null;
      }
    }
    // Most common sport among the games — pools are single-sport in practice.
    const sportCounts = new Map<string, number>();
    for (const g of gameList) {
      const s = String(g.sport ?? "").toUpperCase();
      if (s) sportCounts.set(s, (sportCounts.get(s) ?? 0) + 1);
    }
    const sport = [...sportCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    let syncedAgo: string | null = null;
    if (sport) {
      const { data: syncRow } = await supabase
        .from("sync_state")
        .select("synced_at")
        .eq("sport", sport)
        .maybeSingle();
      syncedAgo = syncedAgoLabel((syncRow as any)?.synced_at ?? null);
    }
    const rank = (g: LiveGame) => (g.status === "in_progress" ? 0 : g.status === "scheduled" ? 1 : 2);
    const sorted = [...gameList].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        // Within live games, swing games float to the top.
        (a.status === "in_progress" && b.status === "in_progress"
          ? Number(b.swing) - Number(a.swing)
          : 0) ||
        new Date(a.starts_at ?? 0).getTime() - new Date(b.starts_at ?? 0).getTime()
    );
    return {
      games: sorted,
      pickByGame,
      syncedAgo,
      finalCount: gameList.filter((g) => g.status === "final").length,
    };
  }

  const unsettled = [...liveRoster.map((p) => ({ ...p, kind: "roster" as const })), ...livePickem.map((p) => ({ ...p, kind: "pickem" as const }))]
    .sort((a, b) => new Date(b.lock_at).getTime() - new Date(a.lock_at).getTime());

  // Over but not awarded yet: these used to sit under "Happening now" as
  // "Live" for weeks. They get their own section, and whoever runs the
  // pool gets a nudge to crown somebody.
  const isLocked = (p: any) => new Date(p.lock_at).getTime() <= now;
  const finishedIds = await loadFinishedPoolIds(
    supabase,
    livePickem.filter(isLocked).map((p) => p.id),
    liveRoster.filter(isLocked).map((p) => p.id)
  );
  const happening = unsettled.filter((p) => !finishedIds.has(p.id));
  const finished = unsettled.filter((p) => finishedIds.has(p.id));

  const standings = new Map<string, { rank: number | null; points: number | null; count: number } | null>();
  const liveData = new Map<string, LivePoolData | null>();
  // Standard pick'em pools go "live" per game, not per pool: once the
  // first game kicks off, the pool renders like a locked one (standing +
  // per-game rows) even though later games are still open for picks.
  // startedPickem tracks those unlocked-but-underway pools. Needs-action
  // derivation above is untouched — such a pool can sit in both places.
  const startedPickem = new Set<string>();
  await Promise.all(
    happening.map(async (p) => {
      const poolLocked = new Date(p.lock_at).getTime() <= now;
      const standardPickem = p.kind === "pickem" && (p as any).variant === "standard";
      if (!poolLocked && !standardPickem) return;
      let underway = poolLocked;
      if (standardPickem) {
        const ld = await pickemLiveGames(p.id);
        if (poolLocked) {
          liveData.set(p.id, ld);
        } else if (
          ld &&
          ld.games.some((g) => g.starts_at != null && new Date(g.starts_at).getTime() <= now)
        ) {
          liveData.set(p.id, ld);
          startedPickem.add(p.id);
          underway = true;
        }
      }
      if (underway) {
        const s = p.kind === "roster" ? await rosterStanding(p.id) : await pickemStanding(p.id);
        standings.set(p.id, s);
      }
    })
  );

  await Promise.all(
    finished.map(async (p) => {
      standings.set(p.id, p.kind === "roster" ? await rosterStanding(p.id) : await pickemStanding(p.id));
    })
  );

  // Survivors nobody joined before kickoff can never start; drop them.
  const liveSurvivors = survivorList.filter((p) => {
    const st = survivorStates.get(p.id);
    if (!st || st.decided) return false;
    const kickedOff = st.firstKickoff != null && new Date(st.firstKickoff).getTime() <= now;
    return !(st.entries.length === 0 && kickedOff);
  });

  const settled = [
    ...settledRoster.map((p) => ({ ...p, kind: "roster" as const, variant: "roster" })),
    ...settledPickem.map((p) => ({ ...p, kind: "pickem" as const })),
  ].sort((a, b) => new Date(b.lock_at).getTime() - new Date(a.lock_at).getTime());

  return (
    <div className="space-y-8">
      <SetupBanner />

      {actions.length > 0 && (
        <div className="rounded-2xl bg-slate-900 p-4 text-white">
          <p className="font-display text-xl font-bold uppercase tracking-wide">
            Needs your action
          </p>
          <div className="mt-3 space-y-2">
            {actions.map((a) => (
              <Link
                key={a.href}
                href={a.href}
                className="flex items-center justify-between gap-3 rounded-xl bg-slate-800 px-4 py-3 hover:bg-slate-700"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold">{a.title}</span>
                  <span className="block text-xs text-slate-400">
                    {a.group} · {a.detail}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-orange-700 px-4 py-1.5 text-sm font-semibold text-white">
                  {a.cta}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {openBetList.length > 0 && (
        <div>
          <SectionTitle>Open bets</SectionTitle>
          <div className="space-y-2">
            {openBetList.map((b: any) => {
              const waiting = betWaitingCount.get(b.id) ?? 0;
              return (
                <Link key={b.id} href={`/groups/${b.group_id}/bets/${b.id}`} className="block">
                  <Card className="transition hover:border-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-display text-lg font-semibold uppercase tracking-wide">
                        {b.title}
                      </p>
                      <span className="shrink-0 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
                        {b.status === "pending" ? "Invites out" : b.status === "awaiting" ? "Settling" : "Live"}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      <span>{groupName.get(b.group_id)}</span>
                      {" · "}
                      {b.status === "pending" && waiting > 0 ? (
                        <span>waiting on {waiting}</span>
                      ) : (
                        <span>{b.points} pts on the line</span>
                      )}
                    </p>
                  </Card>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {openPoolCards.length > 0 && (
        <div>
          <SectionTitle>Open pools</SectionTitle>
          <div className="space-y-2">
            {openPoolCards.map((p) => (
              <OpenPoolCard key={`${p.type}-${p.id}`} pool={p} />
            ))}
          </div>
        </div>
      )}

      <div>
        <SectionTitle>Happening now</SectionTitle>
        {happening.length === 0 && liveSurvivors.length === 0 ? (
          <Card>
            <p className="text-sm text-slate-500">No action on the board. Fix that.</p>
          </Card>
        ) : (
          <div className="space-y-2">
            {happening.map((p: any) => {
              const locked = new Date(p.lock_at).getTime() <= now;
              const inFlight = locked || startedPickem.has(p.id);
              const st = standings.get(p.id);
              const live = inFlight ? liveData.get(p.id) : undefined;
              const href =
                p.kind === "roster"
                  ? `/groups/${p.group_id}/pools/${p.id}`
                  : `/groups/${p.group_id}/pickem/${p.id}`;
              return (
                <HappeningPoolCard
                  key={`${p.kind}-${p.id}`}
                  poolKey={`${p.kind}-${p.id}`}
                  header={
                    <>
                      <Link
                        href={href}
                        className="truncate font-display text-lg font-semibold uppercase tracking-wide hover:text-[#c2410c]"
                      >
                        {p.name}
                      </Link>
                      {variantPill(p.kind, p.variant)}
                    </>
                  }
                  sub={
                    <p className="text-sm text-slate-600">
                      <span className="font-medium text-slate-500">{groupName.get(p.group_id)}</span>
                      {" · "}
                      {inFlight ? (
                        st && st.rank != null ? (
                          <span className="font-semibold text-slate-900">
                            {ordinal(st.rank)} of {st.count} · {st.points} pts
                          </span>
                        ) : (
                          <span>Live{st ? ` · ${st.count} entries` : ""}</span>
                        )
                      ) : (
                        <span>{lockLabel(p.lock_at)}</span>
                      )}
                    </p>
                  }
                  live={
                    live
                      ? {
                          games: live.games,
                          picks: Object.fromEntries(live.pickByGame),
                          syncedAgo: live.syncedAgo,
                          finalCount: live.finalCount,
                        }
                      : null
                  }
                />
              );
            })}
            {liveSurvivors.map((p) => {
                const st = survivorStates.get(p.id)!;
                const mine = st.entries.find((e) => e.user_id === user.id);
                return (
                  <Link key={`survivor-${p.id}`} href={`/groups/${p.group_id}/survivor/${p.id}`} className="block">
                    <Card className="transition hover:border-slate-400">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-display text-lg font-semibold uppercase tracking-wide">
                          {p.name}
                        </p>
                        <span className="inline-block shrink-0 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-900">
                          survivor
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">
                        <span className="font-medium text-slate-500">{groupName.get(p.group_id)}</span>
                        {" · "}
                        {st.entries.length === 0 ? (
                          <span>Starts Week {p.start_week} · no entries yet</span>
                        ) : (
                          <span>
                            <span className="font-semibold text-slate-900">{st.aliveCount} alive</span>
                            {st.currentWeek !== null ? ` · Week ${st.currentWeek}` : ""}
                            {mine
                              ? mine.alive
                                ? " · you're alive"
                                : ` · you're out (W${mine.eliminated_week})`
                              : ""}
                          </span>
                        )}
                      </p>
                    </Card>
                  </Link>
                );
              })}
          </div>
        )}
      </div>

      {finished.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg [&::-webkit-details-marker]:hidden">
            <span className="font-display text-xl font-semibold uppercase tracking-wider text-slate-900">
              Final, not awarded ({finished.length})
            </span>
            <span className="text-sm font-semibold text-slate-600 group-open:hidden">Show</span>
            <span className="hidden text-sm font-semibold text-slate-600 group-open:inline">Hide</span>
          </summary>
          <div className="mt-3 space-y-2">
            {finished.map((p: any) => {
              const st = standings.get(p.id);
              const mineToAward = p.created_by === userId;
              return (
                <Link
                  key={`${p.kind}-${p.id}`}
                  href={`/groups/${p.group_id}/${p.kind === "roster" ? "pools" : "pickem"}/${p.id}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-sm transition hover:border-slate-400"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-display text-lg font-semibold uppercase tracking-wide">
                      {p.name}
                    </span>
                    <span className="block text-sm text-slate-500">
                      {groupName.get(p.group_id)} ·{" "}
                      {!st
                        ? "nobody entered"
                        : st.rank != null
                          ? `you finished ${ordinal(st.rank)} of ${st.count}`
                          : `${st.count} ${st.count === 1 ? "entry" : "entries"}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-accent">
                    {mineToAward ? (st ? "Crown a winner" : "Close it out") : "See the board"}
                  </span>
                </Link>
              );
            })}
          </div>
        </details>
      )}

      {settled.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg [&::-webkit-details-marker]:hidden">
            <span className="font-display text-xl font-semibold uppercase tracking-wider text-slate-900">
              Settled ({settled.length})
            </span>
            <span className="text-sm font-semibold text-slate-600 group-open:hidden">Show</span>
            <span className="hidden text-sm font-semibold text-slate-600 group-open:inline">Hide</span>
          </summary>
          <div className="mt-3 space-y-2">
            {settled.map((p: any) => {
              const href =
                p.kind === "roster"
                  ? `/groups/${p.group_id}/pools/${p.id}`
                  : `/groups/${p.group_id}/pickem/${p.id}`;
              return (
                <Link key={`${p.kind}-${p.id}`} href={href} className="block">
                  <Card className="transition hover:border-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-display text-lg font-semibold uppercase tracking-wide text-slate-500">
                        {p.name}
                      </p>
                      {variantPill(p.kind, p.variant)}
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      <span>{groupName.get(p.group_id)}</span>
                      {" · "}
                      {p.scratched ? (
                        <span>Scratched — no winner</span>
                      ) : (
                        <span>
                          Settled · +{p.winner_points} pts
                        </span>
                      )}
                    </p>
                  </Card>
                </Link>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
