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
import { deadlineVerb, inSoFar, loadDeadlines, loadEntrantCounts, type Deadline } from "@/lib/deadline";
import { EVERYONE } from "@/lib/everyone";
import HomeBoard, { type Move, type Row } from "@/components/home-board";
import { colorOf, groupColors } from "@/lib/group-colors";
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
function lockLabel(iso: string, verb = "Locks") {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET });
  const dayKey = (x: Date) =>
    x.toLocaleDateString("en-US", { timeZone: ET, year: "numeric", month: "numeric", day: "numeric" });
  if (dayKey(d) === dayKey(new Date())) return `${verb} ${time} ET`;
  const diffDays = Math.round((d.getTime() - Date.now()) / 86400000);
  if (diffDays >= 0 && diffDays < 7) {
    return `${verb} ${d.toLocaleDateString("en-US", { weekday: "short", timeZone: ET })} ${time} ET`;
  }
  return `${verb} ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: ET })} ET`;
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
  // Always load every chat: the filter on the board narrows it in place.
  const visibleGroupIds = groupIds;

  // ---- open pools (discovery + my guest seats) ------------------------------
  // Unjoined public pools surface ONLY as discovery cards further down —
  // never in Needs your action. Pools I've joined as a guest are unioned
  // into the member pool lists below, so every downstream section
  // (needs-action, happening, settled) treats them exactly like member
  // pools.
  const discovered = await loadOpenPoolDiscovery(supabase, user.id, groupIds);
  // The Weekly isn't something to discover, it's everybody's next move.
  const weeklyInvites = discovered.filter((p) => p.weekly);
  const openPoolCards = discovered.filter((p) => !p.weekly);
  const myGuests = await loadMyGuestPoolIds(supabase, user.id);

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

  // What to say about time: the next game to lock, not the last.
  const deadlines = await loadDeadlines(
    [
      ...livePickem.filter((p) => p.variant !== "over_under" && new Date(p.lock_at).getTime() > now),
      ...weeklyInvites.map((p) => ({ id: p.id, lock_at: p.lockAt! })),
    ],
    now
  );
  const headCounts = await loadEntrantCounts([
    ...livePickem.filter((p) => p.variant !== "over_under" && new Date(p.lock_at).getTime() > now).map((p) => p.id as string),
    ...weeklyInvites.map((p) => p.id),
  ]);
  const countLabel = (id: string) => (deadlines.has(id) ? `. ${inSoFar(headCounts.get(id) ?? 0)}` : "");
  const dueLabel = (p: { id: string; lock_at?: string; lockAt?: string }) => {
    const d: Deadline = deadlines.get(p.id) ?? { at: (p.lock_at ?? p.lockAt)!, kind: "pool" };
    return lockLabel(d.at, deadlineVerb(d.kind));
  };

  // The Weekly belongs to everybody, whichever chat happens to host it.
  // Its own query, so nothing breaks before migration 037.
  const { data: weeklyRows } = pickemIds.length
    ? await supabase.from("pickem_pools").select("id, description").eq("is_weekly", true).in("id", pickemIds)
    : { data: [] as any[] };
  const weeklyIds = new Set(((weeklyRows ?? []) as any[]).map((p) => p.id as string));
  const prizes = new Map(((weeklyRows ?? []) as any[]).map((p) => [p.id as string, String(p.description ?? "").trim()]));
  const ownerOf = (p: any): string => (weeklyIds.has(p.id) ? EVERYONE : p.group_id);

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
          .select("bet_id, user_id, accepted, approved")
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
  const actions: Move[] = [];
  for (const t of pokerTurns.slice(0, 3)) {
    actions.push({
      href: `/groups/${t.groupId}/poker/${t.tableId}`,
      title: t.tableName,
      groupId: t.groupId,
      cta: "Your move",
      detail: t.deadlineAt
        ? `Hand ${t.handNo}, move by ${kickoffLabel(t.deadlineAt)}`
        : `Hand ${t.handNo}, you're on the clock`,
    });
  }
  for (const p of weeklyInvites) {
    actions.push({ href: p.href, title: p.name, groupId: EVERYONE, cta: "Make your picks", prize: p.prize, detail: `${dueLabel(p)}${countLabel(p.id)}` });
  }
  for (const p of liveRoster) {
    if (new Date(p.lock_at).getTime() > now && !enteredRoster.has(p.id)) {
      actions.push({
        href: `/groups/${p.group_id}/pools/${p.id}`,
        title: p.name,
        groupId: p.group_id,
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
        groupId: ownerOf(p),
        cta: picked > 0 ? "Finish picks" : "Make your picks",
        detail: `${total > 1 && picked > 0 ? `${picked} of ${total} picked. ` : ""}${dueLabel(p)}${countLabel(p.id)}`,
        prize: prizes.get(p.id),
      });
    }
  }
  for (const b of myPendingBets) {
    actions.push({
      href: `/groups/${b.group_id}/bets/${b.id}`,
      title: b.title,
      groupId: b.group_id,
      cta: "Respond",
      detail: `${b.points} pts on the line`,
    });
  }
  // Somebody called a winner and is waiting on this player to agree.
  const needsMySignOff = new Set(
    ((openParts ?? []) as any[])
      .filter((p) => p.user_id === userId && !p.approved)
      .map((p) => p.bet_id)
  );
  for (const b of openBetList) {
    if (b.status !== "awaiting" || !needsMySignOff.has(b.id)) continue;
    actions.push({
      href: `/groups/${b.group_id}/bets/${b.id}`,
      title: b.title,
      groupId: b.group_id,
      cta: "Sign off",
      detail: "Somebody called a winner",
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
          groupId: p.group_id,
          cta: "Join survivor",
          detail: `Starts week ${p.start_week}, ${st.entries.length} in`,
        });
      }
      continue;
    }
    if (mine.alive && !mine.picks.has(st.currentWeek)) {
      actions.push({
        href: `/groups/${p.group_id}/survivor/${p.id}`,
        title: p.name,
        groupId: p.group_id,
        cta: "Make your pick",
        detail: `Week ${st.currentWeek} pick due, ${st.aliveCount} alive`,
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

  const rowBase = (p: any) => ({
    title: p.name as string,
    groupId: ownerOf(p),
    groupName: weeklyIds.has(p.id) ? "Everyone" : ((groupName.get(p.group_id) as string) ?? "Open pool"),
  });
  const poolHref = (p: any) =>
    `/groups/${p.group_id}/${p.kind === "roster" ? "pools" : "pickem"}/${p.id}`;

  // Games being played come first, then whatever locks soonest.
  happening.sort((a, b) => {
    const on = (p: any) => (isLocked(p) || startedPickem.has(p.id) ? 0 : 1);
    return on(a) - on(b) || new Date(a.lock_at).getTime() - new Date(b.lock_at).getTime();
  });
  const liveRows: Row[] = [
    ...happening.map((p: any): Row => {
      const inFlight = isLocked(p) || startedPickem.has(p.id);
      const st = standings.get(p.id);
      const ld = inFlight ? liveData.get(p.id) : undefined;
      return {
        ...rowBase(p),
        key: `${p.kind}-${p.id}`,
        href: poolHref(p),
        value: !inFlight
          ? dueLabel(p)
          : st?.rank != null
            ? `${ordinal(st.rank)} of ${st.count}`
            : "Playing",
        strong: inFlight && st?.rank != null,
        note: !inFlight && weeklyIds.has(p.id) ? [prizes.get(p.id), inSoFar(headCounts.get(p.id) ?? 0)].filter(Boolean).join(". ") : inFlight && st?.points != null ? `${st.points} ${st.points === 1 ? "pt" : "pts"}` : undefined,
        live: ld
          ? {
              games: ld.games,
              picks: Object.fromEntries(ld.pickByGame),
              syncedAgo: ld.syncedAgo,
              finalCount: ld.finalCount,
            }
          : null,
      };
    }),
    ...liveSurvivors.map((p): Row => {
      const st = survivorStates.get(p.id)!;
      const me = st.entries.find((e) => e.user_id === userId);
      return {
        ...rowBase(p),
        key: `survivor-${p.id}`,
        href: `/groups/${p.group_id}/survivor/${p.id}`,
        value: st.entries.length === 0 ? `Starts week ${p.start_week}` : `${st.aliveCount} alive`,
        strong: st.entries.length > 0,
        note: me ? (me.alive ? "You're still in" : `You went out in week ${me.eliminated_week}`) : "Survivor",
      };
    }),
    ...openBetList.map((b: any): Row => {
      const waiting = betWaitingCount.get(b.id) ?? 0;
      return {
        key: `bet-${b.id}`,
        href: `/groups/${b.group_id}/bets/${b.id}`,
        title: b.title,
        groupId: b.group_id,
        groupName: groupName.get(b.group_id) ?? "",
        value: `${b.points} pts`,
        note:
          b.status === "pending"
            ? waiting > 0
              ? `Bet, waiting on ${waiting}`
              : "Bet, needs a taker"
            : b.status === "awaiting"
              ? "Bet, signing off"
              : "Bet",
      };
    }),
  ];

  const finishedRows = finished.map((p: any): Row => {
    const st = standings.get(p.id);
    return {
      ...rowBase(p),
      key: `${p.kind}-${p.id}`,
      href: poolHref(p),
      value: p.created_by === userId ? (st ? "Crown a winner" : "Close it out") : "See the board",
      note: !st
        ? "Nobody entered"
        : st.rank != null
          ? `You finished ${ordinal(st.rank)} of ${st.count}`
          : `${st.count} ${st.count === 1 ? "entry" : "entries"}`,
    };
  });

  const settledRows = settled.map((p: any): Row => ({
    ...rowBase(p),
    key: `${p.kind}-${p.id}`,
    href: poolHref(p),
    value: p.scratched ? "Scratched" : p.winner_user_id === userId ? `You won ${p.winner_points}` : `${p.winner_points} pts`,
    strong: p.winner_user_id === userId,
  }));

  const colors = groupColors([...groupIds].reverse());

  return (
    <div className="space-y-6">
      <SetupBanner />
      <HomeBoard
        chats={groups.map((g) => ({ id: g.id, name: g.name, color: colorOf(colors, g.id) }))}
        initialChat={groupFilter && groupIds.includes(groupFilter) ? groupFilter : null}
        moves={actions}
        live={liveRows}
        finished={finishedRows}
        settled={settledRows}
        openPools={
          openPoolCards.length > 0 ? (
            <section>
              <h2 className="mb-2 font-display text-2xl font-extrabold">Open to anyone</h2>
              <div className="space-y-2">
                {openPoolCards.map((p) => (
                  <OpenPoolCard key={`${p.type}-${p.id}`} pool={p} />
                ))}
              </div>
            </section>
          ) : null
        }
      />
    </div>
  );
}
