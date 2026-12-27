import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { SignInButton } from "@/components/AuthButtons";
import { savePickemPick, savePropPick, setPickemLines, awardPickemWinner, scratchPickemPool, getRecentPropPlayers, getCopyableLinePools, saveConfidencePick, clearPickemPick } from "@/lib/pickem-actions";
import { computePickemLeaderboard, CONFIDENCE_PICK_COUNT, coveringTeam, gameWinner } from "@/lib/pickem-scoring";
import { getAvatarMap } from "@/lib/avatars";
import { Avatar } from "@/components/Avatar";
import { PROP_STAT_LABELS } from "@/lib/prop-stats";
import { STANDARD_HOW_IT_WORKS, OVER_UNDER_HOW_IT_WORKS, ATS_HOW_IT_WORKS, CONFIDENCE_HOW_IT_WORKS, CONFIDENCE_ATS_HOW_IT_WORKS, CONFIDENCE_ATS_CBB_HOW_IT_WORKS, LEGACY_CONFIDENCE_ATS_CBB_HOW_IT_WORKS } from "@/lib/pickem-copy";
import { inputClass, Card, SectionTitle, SubmitButton } from "@/components/ui";
import PickemGameCard from "@/components/pickem-game-card";
import { undoAward } from "@/lib/award-actions";
import { assess } from "@/lib/auto-award";
import { SETTLE_HOURS } from "@/lib/auto-award-logic";
import { copyPicks, setWeeklyPrize, setWeeklyRepeats } from "@/lib/weekly-actions";
import { weeklyOffer } from "@/lib/weekly-logic";
import type { SidePicks } from "@/lib/pick-look";
import { deadlineVerb, inSoFar, loadDeadlines, loadEntrantCounts, poolDeadline } from "@/lib/deadline";
import { bestSource, type PickSource } from "@/lib/weekly-logic";
import { joinOpenPool } from "@/lib/open-pool-actions";
import { isSiteCommissioner } from "@/lib/commissioner";
import { colorOf, groupColors } from "@/lib/group-colors";
import ChatBoard from "@/components/chat-board";
import ShareButton from "@/components/share-button";
import { poolOpenText, poolRaceText } from "@/lib/chat-copy";
import { poolShareUrl, siteUrl } from "@/lib/share-url";
import ConfirmButton from "@/components/confirm-button";
import PropCard from "@/components/prop-card";
import PropLinesEditor, { type PropLineDraft } from "@/components/prop-lines-editor";
import PoolSwitcher from "@/components/pool-switcher";
import RememberContext from "@/components/remember-context";
import { loadMyGroups, loadMyPools } from "@/lib/my-pools";
import { loadSeasonForPool } from "@/lib/season";
import { getGroupLifetime } from "@/lib/lifetime";

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function fmtLock(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Share-link preview: the pool's own name in the link card, not the
// generic "The Big Board". Runs with the service client so link crawlers
// — never signed in — still get the name. Falls back to generic when
// the pool can't be read. The og:image itself comes from the
// opengraph-image.tsx route in this folder (file convention).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; poolId: string }>;
}): Promise<Metadata> {
  const { id, poolId } = await params;
  try {
    const supabase = createServiceClient();
    const [{ data: pool }, { data: group }, { count }] = await Promise.all([
      supabase
        .from("pickem_pools")
        .select("*")
        .eq("id", poolId)
        .maybeSingle(),
      supabase.from("groups").select("name").eq("id", id).maybeSingle(),
      supabase
        .from("pickem_pool_games")
        .select("game_id", { count: "exact", head: true })
        .eq("pool_id", poolId),
    ]);
    if (!pool) return { title: "The Big Board" };
    const offer = weeklyOffer(pool);
    const title = offer ? `${pool.name}: ${offer}` : `${pool.name} — The Big Board`;
    const lock = new Date(pool.lock_at).toLocaleString("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const description = pool.is_public
      ? `Open to anyone. ${count ?? 0} games, and each one locks at kickoff.`
      : `${group?.name ?? "A pool"} · ${count ?? 0} games · locks ${lock} ET`;
    return {
      title,
      description,
      openGraph: { title, description, type: "website" },
      twitter: { card: "summary_large_image", title, description },
    };
  } catch {
    return { title: "The Big Board" };
  }
}

export default async function PickemPoolPage({
  params,
}: {
  params: Promise<{ id: string; poolId: string }>;
}) {
  const { id, poolId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Public preview for share links: a crawler or signed-out visitor
    // sees the pool's name and the sign-in prompt — that's the point of
    // the link. Picks and the leaderboard stay behind sign-in; only the
    // pool's name, group, game count, and lock are public. Falls back
    // to the old "/" bounce if the pool can't be read without a session.
    try {
      const service = createServiceClient();
      const [{ data: pool }, { data: group }, { count }] = await Promise.all([
        service
          .from("pickem_pools")
          .select("*")
          .eq("id", poolId)
          .maybeSingle(),
        service.from("groups").select("name").eq("id", id).maybeSingle(),
        service
          .from("pickem_pool_games")
          .select("game_id", { count: "exact", head: true })
          .eq("pool_id", poolId),
      ]);
      if (!pool) redirect(`/groups/${id}`);
      const locked = new Date(pool.lock_at).getTime() <= Date.now();
      return (
        <div className="space-y-5">
          <div>
            {!pool.is_public && (
              <Link
                href={`/groups/${id}`}
                className="text-[13px] text-slate-500 underline-offset-4 hover:underline"
              >
                ← {group?.name ?? "Group"}
              </Link>
            )}
            <h1 className="mt-1.5 font-display text-4xl font-bold leading-none">
              {pool.name}
            </h1>
            <p className="mt-1.5 text-xs font-semibold text-slate-500">
              {count ?? 0} games ·{" "}
              {locked ? (
                <span className="font-semibold text-red-600">locked</span>
              ) : pool.is_public ? (
                <span>each one locks at kickoff</span>
              ) : (
                <span>
                  locks <span className="font-semibold">{fmtLock(pool.lock_at)} ET</span>
                </span>
              )}
            </p>
          </div>
          {pool.is_weekly && pool.description && (
            <p className="text-lg font-bold">
              <span className="bg-[#ffd23f] box-decoration-clone px-1.5 py-0.5">{pool.description}</span>
            </p>
          )}
          <Card>
            <p className="text-sm text-slate-700">
              Sign in to see the board and make your picks.
            </p>
            <div className="mt-4">
              <SignInButton next={`/groups/${id}/pickem/${poolId}`} />
            </div>
          </Card>
        </div>
      );
    } catch {
      redirect("/");
    }
  }

  const { data: pool } = await supabase.from("pickem_pools").select("*").eq("id", poolId).single();
  if (!pool) redirect(`/groups/${id}`);

  // Guests (open pools) aren't group members — their way back is the
  // Pools tab, not the group page they can't open.
  const { data: membership } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("group_id", pool.group_id)
    .eq("user_id", user.id)
    .maybeSingle();
  const isMember = Boolean(membership);
  const prize = pool.is_weekly ? String(pool.description ?? "").trim() : "";

  // An open pool, tapped from a chat by somebody who hasn't joined. The
  // games are hidden from them until they do, so say what this is and let
  // them in with one tap.
  if (!isMember && pool.is_public) {
    const { data: guest } = await supabase
      .from("pool_guests")
      .select("id")
      .eq("pool_type", "pickem")
      .eq("pool_id", poolId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!guest) {
      const over = new Date(pool.lock_at).getTime() <= Date.now();
      const [dues, counts] = await Promise.all([loadDeadlines([pool], Date.now()), loadEntrantCounts([poolId])]);
      const due = dues.get(poolId)!;
      return (
        <div className="py-4">
          <h1 className="font-display text-[2.6rem] font-extrabold leading-none [text-wrap:balance]">{pool.name}</h1>
          <p className="mt-3 text-lg text-slate-600">
            {over
              ? "This one has locked, but you can still see how it went."
              : `Free to play, open to anyone. ${deadlineVerb(due.kind)} ${fmtLock(due.at)} ET.`}
          </p>
          {prize && <p className="mt-3 text-lg font-bold"><span className="bg-[#ffd23f] box-decoration-clone px-1.5 py-0.5">{prize}</span></p>}
          <p className="mt-2 text-lg font-bold">{inSoFar(counts.get(poolId) ?? 0)}</p>
          <form action={joinOpenPool.bind(null, "pickem", poolId)} className="mt-6">
            <SubmitButton>{over ? "See the board" : "I'm in"}</SubmitButton>
          </form>
        </div>
      );
    }
  }

  const { data: links } = await supabase
    .from("pickem_pool_games")
    .select("game_id, spread")
    .eq("pool_id", poolId);
  const gameIds = ((links ?? []) as any[]).map((l) => l.game_id);
  // Frozen lines for against-the-spread pools (snapshotted at creation).
  const spreadByGame = new Map<string, number | null>(
    ((links ?? []) as any[]).map((l) => {
      const s = l.spread == null ? null : Number(l.spread);
      return [l.game_id, Number.isFinite(s as number) ? (s as number) : null] as [
        string,
        number | null,
      ];
    })
  );

  const { data: games } = gameIds.length
    ? await supabase
        .from("games")
        .select("id, label, home_team, away_team, starts_at, status, home_score, away_score, sport")
        .in("id", gameIds)
        .order("starts_at", { ascending: true })
    : { data: [] };
  const gameList = ((games ?? []) as any[]);

  const { data: myPicks } = await supabase
    .from("pickem_picks")
    .select("game_id, picked_team, confidence")
    .eq("pool_id", poolId)
    .eq("user_id", user.id);
  const myPickByGame = new Map(((myPicks ?? []) as any[]).map((p) => [p.game_id, p.picked_team]));
  const myRankByGame = new Map(
    ((myPicks ?? []) as any[])
      .filter((p) => p.confidence != null)
      .map((p) => [p.game_id, Number(p.confidence)])
  );


  const nowMs = Date.now();
  const locked = new Date(pool.lock_at).getTime() <= nowMs;
  const isOverUnder = pool.variant === "over_under";
  // Props all lock together; games lock one at a time.
  const due = isOverUnder
    ? { at: pool.lock_at as string, kind: "pool" as const }
    : poolDeadline(pool.lock_at, gameList.map((g: any) => g.starts_at), nowMs);
  const isConfidence = pool.variant === "confidence";

  // Per-game reveal for standard pick'em: a game's picks go public once
  // THAT game kicks off — nobody can pick or change it anymore — even
  // while the pool itself is still open for later games. Pool lock still
  // reveals everything. Over/under props stay pool-lock-only by design.
  const gameStarted = (g: any) =>
    g.starts_at != null && new Date(g.starts_at).getTime() <= nowMs;
  const anyStarted = !isOverUnder && gameList.some(gameStarted);

  // Everyone's picks, revealed per the rule above — the trash-talk view.
  // Kept secret until a game starts so nobody can copy a live pick.
  // Ordered away-team first to match the button layout.
  const revealByGame = new Map<string, SidePicks[]>();
  if ((locked || anyStarted) && gameList.length > 0) {
    const { data: allPicks } = await supabase
      .from("pickem_picks")
      .select("user_id, game_id, picked_team, confidence, profiles(display_name)")
      .eq("pool_id", poolId);
    const byGame = new Map<string, Map<string, { label: string; name: string; me: boolean }[]>>();
    for (const p of (allPicks ?? []) as any[]) {
      const team = String(p.picked_team ?? "").toUpperCase();
      // Confidence pools reveal the rank with the name — "Big Red (5)"
      // — so the board shows who was most sure, not just who picked it.
      const name = (p.profiles?.display_name ?? "Player") as string;
      const label =
        name +
        (isConfidence && p.confidence != null ? ` (${p.confidence})` : "");
      if (!byGame.has(p.game_id)) byGame.set(p.game_id, new Map());
      const m = byGame.get(p.game_id)!;
      if (!m.has(team)) m.set(team, []);
      m.get(team)!.push({ label, name, me: p.user_id === user.id });
    }
    for (const g of gameList) {
      const m = byGame.get(g.id);
      if (!m) continue;
      const away = String(g.away_team ?? "").toUpperCase();
      const home = String(g.home_team ?? "").toUpperCase();
      const ordered = [away, home]
        .filter((t, i, a) => t !== "" && a.indexOf(t) === i)
        .map((t) => ({ team: t, names: (m.get(t) ?? []).map((p) => p.label).sort(), who: m.get(t) ?? [] }))
        .filter((r) => r.names.length > 0);
      for (const [t, who] of m) {
        if (t !== away && t !== home) ordered.push({ team: t, names: who.map((p) => p.label).sort(), who });
      }
      revealByGame.set(g.id, ordered);
    }
  }
  const isCommish = pool.created_by === user.id;
  const useSpread = !isOverUnder && Boolean(pool.use_spread);
  const allFinal = gameList.length > 0 && gameList.every((g: any) => g.status === "final");

  const { data: propLines } = isOverUnder
    ? await supabase
        .from("pickem_lines")
        .select("id, player_name, team, stat_key, line")
        .eq("pool_id", poolId)
        .order("created_at", { ascending: true })
    : { data: [] as any[] };
  const propLineList = (propLines ?? []) as any[];

  // Live actuals for the over/under tracker: sum each line's stat across the
  // pool's linked games from the latest synced data. Includes in-progress
  // games, so the number moves as the commish taps Refresh scores — grading
  // itself still waits for every game to be final.
  const normName = (s: unknown) => String(s ?? "").trim().toUpperCase();
  const liveActualByLine = new Map<string, number>();
  if (isOverUnder && gameIds.length > 0 && propLineList.length > 0) {
    const { data: statLines } = await supabase
      .from("game_stat_lines")
      .select("player_name, team, stats")
      .in("game_id", gameIds);
    const totals = new Map<string, number>();
    for (const sl of (statLines ?? []) as any[]) {
      const stats = (sl.stats ?? {}) as Record<string, number>;
      for (const [k, v] of Object.entries(stats)) {
        const key = `${normName(sl.player_name)}|${normName(sl.team)}|${k}`;
        totals.set(key, (totals.get(key) ?? 0) + Number(v || 0));
      }
    }
    for (const l of propLineList) {
      const key = `${normName(l.player_name)}|${normName(l.team)}|${l.stat_key}`;
      if (totals.has(key)) liveActualByLine.set(l.id, totals.get(key)!);
    }
  }
  const anyLive = gameList.some((g: any) => g.status === "in_progress");

  const { data: myPropPicks } = isOverUnder
    ? await supabase
        .from("pickem_prop_picks")
        .select("line_id, side")
        .eq("pool_id", poolId)
        .eq("user_id", user.id)
    : { data: [] as any[] };
  const mySideByLine = new Map(
    ((myPropPicks ?? []) as any[]).map((p) => [p.line_id, p.side])
  );

  const board = await computePickemLeaderboard(supabase, poolId);
  const avatars = await getAvatarMap(supabase, board.map((r) => r.user_id));

  const { data: winnerRows } = await supabase
    .from("pickem_pool_winners")
    .select("user_id")
    .eq("pool_id", poolId);
  const winnerIds = new Set(((winnerRows ?? []) as any[]).map((w) => w.user_id));
  const winnerNames = board.filter((r) => winnerIds.has(r.user_id)).map((r) => r.display_name);
  const leaderNames =
    board.length > 0
      ? board.filter((r) => r.points === board[0].points).map((r) => r.display_name)
      : [];

  const savePick = savePickemPick.bind(null, poolId);
  const saveConfidence = saveConfidencePick.bind(null, poolId);
  const clearPick = clearPickemPick.bind(null, poolId);
  const saveProp = savePropPick.bind(null, poolId);
  const setLines = setPickemLines.bind(null, poolId);
  const awardWinner = awardPickemWinner.bind(null, poolId);
  const scratchPool = scratchPickemPool.bind(null, poolId);

  const existingDrafts: PropLineDraft[] = propLineList.map((l) => ({
    player_name: l.player_name,
    team: l.team ?? "",
    stat_key: l.stat_key,
    line: String(l.line),
  }));

  // Recent participants for the lines editor's player picker — only fetched
  // when the editor actually renders (commish, pre-lock).
  const recentPlayers =
    isOverUnder && isCommish && !locked ? await getRecentPropPlayers(poolId) : [];

  // Other over/under pools this commish created, as copy sources for the
  // lines editor — same render condition.
  const copySources =
    isOverUnder && isCommish && !locked ? await getCopyableLinePools(poolId) : [];

  // CBB confidence pools grade against the closing line (the sync
  // refreshes each game's frozen line until tip-off), so they get
  // their own copy; every other ATS pool still freezes at creation.
  const isCbb = gameList.some((g: any) => String(g.sport ?? "").toUpperCase() === "CBB");
  const howItWorks = (() => {
    const saved = pool.is_weekly ? "" : (pool.description ?? "").trim();
    const confidenceAtsCopy =
      isCbb && useSpread ? CONFIDENCE_ATS_CBB_HOW_IT_WORKS : CONFIDENCE_ATS_HOW_IT_WORKS;
    // Blank → variant default. Also repairs pools saved with the standard
    // default while on over/under (the old form's defaultValue bug) — a
    // commish who deliberately typed that text into an over/under pool is
    // not a case worth preserving the wrong copy for. Same repair for
    // against-the-spread pools: the untouched standard default would tell
    // players to pick winners in a pool that grades covers. And for
    // confidence pools, which need the rank rules, not the standard ones.
    if (!saved)
      return isOverUnder
        ? OVER_UNDER_HOW_IT_WORKS
        : isConfidence
          ? useSpread
            ? confidenceAtsCopy
            : CONFIDENCE_HOW_IT_WORKS
          : useSpread
            ? ATS_HOW_IT_WORKS
            : STANDARD_HOW_IT_WORKS;
    if (isConfidence && saved === STANDARD_HOW_IT_WORKS)
      return useSpread ? confidenceAtsCopy : CONFIDENCE_HOW_IT_WORKS;
    // Pools created with the pre-clarity CBB copy get the new one,
    // so the late-lines sentence shows up on existing pools too.
    if (isConfidence && useSpread && isCbb && saved === LEGACY_CONFIDENCE_ATS_CBB_HOW_IT_WORKS)
      return CONFIDENCE_ATS_CBB_HOW_IT_WORKS;
    if (isOverUnder && saved === STANDARD_HOW_IT_WORKS) return OVER_UNDER_HOW_IT_WORKS;
    if (useSpread && saved === STANDARD_HOW_IT_WORKS) return ATS_HOW_IT_WORKS;
    return pool.description;
  })();

  // Detail-first header (2026-10-30): the switcher replaces the back
  // links and the title — the pool's name is the header, the rest of
  // your pools are one tap away, and the group shows up as one quiet
  // all-time line instead of a hallway you walk back through.
  const myPools = await loadMyPools(supabase, user.id);
  const myGroups = await loadMyGroups(supabase, user.id);
  // If this pool is a round of a season, the switcher gets a row up to
  // the season home. Null (and silent) until migration 029 lands.
  const seasonLink = await loadSeasonForPool(supabase, poolId);
  let share: { text: string; url: string } | null = null;
  let allTime: { rank: number; total: number; points: number; groupName: string } | null = null;
  if (isMember) {
    const lifetime = await getGroupLifetime(supabase, id);
    const [{ data: memberRows }, { data: groupRow }] = await Promise.all([
      supabase
        .from("group_members")
        .select("user_id, profiles(display_name)")
        .eq("group_id", id),
      supabase.from("groups").select("invite_token").eq("id", id).maybeSingle(),
    ]);
    const inIds = new Set(board.map((r) => r.user_id));
    share = {
      url: await poolShareUrl(groupRow?.invite_token, `/groups/${id}/pickem/${poolId}`),
      text: locked
        ? poolRaceText({
            pool: pool.name,
            leaders: board.length > 0 && board[0].points > 0 ? leaderNames : [],
            points: board[0]?.points ?? 0,
            over: allFinal,
          })
        : poolOpenText({
            pool: pool.name,
            lock: fmtLock(due.at),
            kind: due.kind,
            inCount: board.length,
            missing: ((memberRows ?? []) as any[])
              .filter((m) => !inIds.has(m.user_id))
              .map((m) => m.profiles?.display_name ?? "Player"),
          }),
    };
    const standings = ((memberRows ?? []) as any[])
      .map((m) => ({ user_id: m.user_id as string, points: lifetime.get(m.user_id)?.points ?? 0 }))
      .sort((a, b) => b.points - a.points);
    const idx = standings.findIndex((s) => s.user_id === user.id);
    if (idx >= 0) {
      allTime = {
        rank: idx + 1,
        total: standings.length,
        points: standings[idx].points,
        groupName: myGroups.find((g) => g.id === id)?.name ?? "the group",
      };
    }
  }

  // Open pools: one board, narrowed by chat.
  const isOpenPool = Boolean(pool.is_public);
  const anyDecided = gameList.some((g: any) => g.status !== "scheduled");
  let openBoard: React.ReactNode = null;
  if (isOpenPool) {
    const colors = groupColors(myGroups.map((g) => g.id).reverse());
    const { data: people } = myGroups.length
      ? await supabase
          .from("group_members")
          .select("group_id, user_id, profiles(display_name)")
          .in("group_id", myGroups.map((g) => g.id))
      : { data: [] as any[] };
    openBoard = (
      <ChatBoard
        me={user.id}
        pool={pool.name}
        lock={fmtLock(due.at)}
        lockKind={due.kind}
        prize={prize}
        url={await siteUrl(`/groups/${id}/pickem/${poolId}`)}
        phase={allFinal ? "final" : anyDecided ? "race" : "open"}
        imageBase={`/api/results?kind=pickem&pool=${poolId}`}
        rows={board.map((r) => ({
          id: r.user_id,
          name: r.display_name,
          animal: avatars.get(r.user_id) ?? null,
          points: r.points,
          correct: r.correct,
          decided: r.total_decided,
        }))}
        chats={myGroups
          .map((g) => ({
            id: g.id,
            name: g.name,
            color: colorOf(colors, g.id),
            members: ((people ?? []) as any[])
              .filter((m) => m.group_id === g.id)
              .map((m) => ({ id: m.user_id as string, name: (m.profiles?.display_name as string) ?? "Player" })),
          }))
          .filter((c) => c.members.length > 1)}
      />
    );
  }

  // Already picked some of these games in another pool? Offer to bring
  // those picks over. A Top 5 pool needs ranks, so only another Top 5 fits.
  let source: ReturnType<typeof bestSource> = null;
  if (!locked && !isOverUnder) {
    const fillable = new Set<string>(
      gameList.filter((g: any) => !gameStarted(g) && !myPickByGame.has(g.id)).map((g: any) => g.id)
    );
    const room = !isConfidence || (myPicks?.length ?? 0) < CONFIDENCE_PICK_COUNT;
    if (fillable.size > 0 && room) {
      const { data: elsewhere } = await supabase
        .from("pickem_picks")
        .select("pool_id, game_id, confidence, pickem_pools(*)")
        .eq("user_id", user.id)
        .neq("pool_id", poolId)
        .in("game_id", [...fillable]);
      const usedRanks = new Set(myRankByGame.values());
      const byPool = new Map<string, PickSource>();
      for (const p of (elsewhere ?? []) as any[]) {
        if (!p.pickem_pools) continue;
        if (isConfidence && (p.confidence == null || usedRanks.has(Number(p.confidence)))) continue;
        const s: PickSource = byPool.get(p.pool_id) ?? {
          poolId: p.pool_id,
          name: p.pickem_pools.name,
          isWeekly: Boolean(p.pickem_pools.is_weekly),
          gameIds: [],
        };
        s.gameIds.push(p.game_id);
        byPool.set(p.pool_id, s);
      }
      source = bestSource([...byPool.values()], fillable);
    }
  }

  const unpicked = isOverUnder
    ? 0
    : isConfidence
      ? CONFIDENCE_PICK_COUNT - (myPicks?.length ?? 0)
      : gameList.filter((g: any) => !gameStarted(g) && !myPickByGame.has(g.id)).length;
  // Once games are under way and your card is done, the race goes on top.
  const raceFirst = locked || (anyStarted && unpicked === 0);

  const leaderboardSection = openBoard ?? (
    <div>
      <SectionTitle>Leaderboard</SectionTitle>
      {board.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">{locked ? "Nobody made a pick." : "No picks yet. Be the first."}</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {board.map((r, i) => (
            <Card key={r.user_id} className={r.user_id === user.id ? "border-slate-400" : ""}>
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2.5 font-semibold">
                  <span className="font-display text-lg tabular-nums text-slate-500">{i + 1}</span>
                  <Avatar name={r.display_name} animal={avatars.get(r.user_id)} size={30} />
                  <span>
                    {r.display_name}
                    {r.user_id === user.id && <span className="ml-1 text-xs font-normal text-slate-500">(you)</span>}
                  </span>
                </p>
                <p className="font-display text-3xl font-bold tabular-nums leading-none">
                  {r.points}
                  <span className="ml-1 align-middle text-xs font-normal text-slate-500">
                    {r.correct}/{r.total_decided}
                  </span>
                </p>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );

  const picksSection = isOverUnder ? (
      <div>
        <SectionTitle>{locked ? "The games" : "Make your picks"}</SectionTitle>
        {isCommish && !locked && (
          <div className="mb-4">
            <PropLinesEditor action={setLines} existing={existingDrafts} recentPlayers={recentPlayers} copySources={copySources} />
          </div>
        )}
        {propLineList.length > 0 ? (
          <div className="space-y-3">
            {propLineList.map((l: any) => (
              <PropCard
                key={l.id}
                line={{
                  id: l.id,
                  player_name: l.player_name,
                  team: l.team,
                  stat_label: PROP_STAT_LABELS[l.stat_key] ?? l.stat_key,
                  stat_key: l.stat_key,
                  line: l.line,
                }}
                mySide={mySideByLine.get(l.id) ?? null}
                canPick={!locked}
                current={liveActualByLine.get(l.id) ?? null}
                live={anyLive}
                action={saveProp}
              />
            ))}
          </div>
        ) : (
          <Card>
            <p className="text-sm text-slate-500">
              {isCommish
                ? "Set the lines above to open the board."
                : "The commish hasn't set the lines yet — check back soon."}
            </p>
          </Card>
        )}
        {!locked && propLineList.length > 0 && (
          <p className="mt-2 text-xs text-slate-500">
            Tap over or under on each prop — tap the other side to change your
            mind. Everything locks at {fmtLock(pool.lock_at)} ET.
          </p>
        )}
      </div>
    ) : (
      <div>
        <div className="flex items-baseline justify-between gap-4">
          <SectionTitle>{locked ? "The games" : "Make your picks"}</SectionTitle>
          {!locked && !isConfidence && gameList.length > 0 && (
            <span className="text-[15px] font-semibold">
              {myPickByGame.size >= gameList.length ? `All ${gameList.length} in` : `${myPickByGame.size} of ${gameList.length}`}
            </span>
          )}
        </div>
        {isConfidence && !locked && (
          <p className="mb-3 text-sm text-slate-600">
            Your Top 5:{" "}
            <span className="font-semibold text-slate-900">
              {myPicks?.length ?? 0} of {CONFIDENCE_PICK_COUNT}
            </span>{" "}
            ranked
            {(myPicks?.length ?? 0) < CONFIDENCE_PICK_COUNT &&
              " — tap a team to pick it, then set its rank"}
          </p>
        )}
        {source && (
          <form
            action={copyPicks.bind(null, poolId, source.poolId)}
            className="mb-4 flex items-center justify-between gap-4 rounded-md bg-slate-100 p-4"
          >
            <p className="text-[15px]">
              <span className="font-semibold">
                You already picked {source.count} {source.count === 1 ? "game" : "games"} in {source.name}.
              </span>{" "}
              Use the same picks here? You can change any of them after.
            </p>
            <SubmitButton>Use my picks</SubmitButton>
          </form>
        )}
        <div className="space-y-5">
          {gameList.map((g: any) => (
            <PickemGameCard
              key={g.id}
              game={g}
              myPick={myPickByGame.get(g.id) ?? null}
              canPick={!locked && new Date(g.starts_at).getTime() > Date.now()}
              winner={
                g.status !== "final" ? null : useSpread ? coveringTeam(g, spreadByGame.get(g.id) ?? null) : gameWinner(g)
              }
              reveal={locked || gameStarted(g) ? revealByGame.get(g.id) ?? [] : null}
              spread={useSpread ? (spreadByGame.get(g.id) ?? null) : null}
              action={savePick}
              confidenceMode={isConfidence}
              myRank={myRankByGame.get(g.id) ?? null}
              usedRanks={[...myRankByGame.entries()]
                .filter(([gid]) => gid !== g.id)
                .map(([, r]) => r)}
              onRank={saveConfidence}
              onClear={clearPick}
            />
          ))}
        </div>
        {!locked && (
          <p className="mt-2 text-xs text-slate-500">
            {isConfidence
              ? "Tap a team to pick it — your highest free rank is assigned, then tap a rank to move it. Remove frees the rank. Each game locks at its own kickoff."
              : "Tap a team to pick — tap the other to change your mind. Each game locks at its own kickoff."}
          </p>
        )}
      </div>
    );

  // Commish only: why this finished pool hasn't settled itself.
  let settleNote: string | null = null;
  if (isCommish && locked && allFinal && !pool.winner_user_id && !pool.scratched && pool.auto_award) {
    const { verdict } = await assess(supabase, "pickem", poolId, new Date());
    settleNote =
      verdict.state === "hold"
        ? verdict.reason
        : `This settles itself about ${SETTLE_HOURS} hours after the last kickoff, once the stats stop moving. Or do it now.`;
  }

  return (
    <div className="space-y-6">
      <RememberContext poolHref={`/groups/${id}/pickem/${poolId}`} groupId={id} />
      <div>
        <PoolSwitcher
          pools={myPools}
          groups={myGroups}
          currentKey={`pickem:${poolId}`}
          currentName={pool.name}
          currentGroupName={pool.is_weekly ? "Everyone" : myGroups.find((g) => g.id === id)?.name}
          seasonHref={
            seasonLink
              ? `/groups/${seasonLink.season.group_id}/pickem/season/${seasonLink.season.id}`
              : undefined
          }
          seasonName={seasonLink?.season.name}
        />
        <p className="mt-1 text-sm text-slate-500">
          {pool.week ? `Week ${pool.week} · ` : ""}
          {isConfidence ? "Top 5 confidence · " : ""}
          {useSpread
            ? isCbb
              ? "Against the spread · lines follow the live line until tip-off"
              : "Against the spread · lines set when the pool was created"
            : isOverUnder
              ? "over/under"
              : "pick'em"}{" "}
          ·{" "}
          {locked ? (
            <span className="font-semibold text-red-600">locked</span>
          ) : (
            <span>
              {deadlineVerb(due.kind).toLowerCase()} <span className="font-semibold">{fmtLock(due.at)} ET</span>
            </span>
          )}
        </p>
        {prize && <p className="mt-2 text-[15px] font-bold"><span className="bg-[#ffd23f] box-decoration-clone px-1.5 py-0.5">{prize}</span></p>}
        {!locked && <p className="mt-1 text-[15px] font-bold">{inSoFar(board.length)}</p>}
        {!pool.is_weekly && allTime && (
          <p className="mt-2 text-sm text-slate-500">
            All-time in {allTime.groupName} —{" "}
            <span className="font-semibold text-slate-700">
              {ordinal(allTime.rank)} of {allTime.total}
            </span>{" "}
            · {allTime.points} pts ·{" "}
            <Link href={`/groups/${id}`} className="underline underline-offset-4 hover:text-slate-700">
              Full board
            </Link>
          </p>
        )}
        {share && !isOpenPool && (
          <div className="mt-3">
            <ShareButton
              text={share.text}
              url={share.url}
              label={locked ? "Send the board to the chat" : "Rally the chat"}
              imageUrl={locked && anyDecided && board.length > 0 ? `/api/results?kind=pickem&pool=${poolId}` : undefined}
            />
          </div>
        )}
      </div>

      {/* While picks are open the picks come first: that's what people
          tapped the link in the chat to do. Once it locks, the race does. */}
      {raceFirst ? leaderboardSection : picksSection}
      {raceFirst ? picksSection : leaderboardSection}
      <Card>
        <SectionTitle>How it works</SectionTitle>
        <p className="whitespace-pre-wrap text-sm text-slate-700">{howItWorks}</p>
        {pool.is_weekly && (
          <p className="mt-3 text-sm text-slate-700">
            You&rsquo;re playing everyone, and your own chats at the same time. The best score in each chat takes 10
            points on that chat&rsquo;s board. Every game locks at its own kickoff, so you can still join midweek.
          </p>
        )}
      </Card>

      {pool.is_weekly && isSiteCommissioner(user) && !locked && (
        <form action={setWeeklyPrize.bind(null, poolId)}>
          <label htmlFor="prize" className="text-[15px] font-semibold">
            This week&rsquo;s prize
          </label>
          <div className="mt-1.5 flex items-center gap-3">
            <input
              id="prize"
              name="prize"
              maxLength={80}
              defaultValue={prize}
              placeholder="$10 prize"
              className={inputClass}
            />
            <SubmitButton>Save</SubmitButton>
          </div>
          <p className="mt-1.5 text-sm text-slate-600">
            Everyone sees it, and it&rsquo;s on you to pay it. Leave it blank for no prize. It doesn&rsquo;t carry over to
            next week.
          </p>
        </form>
      )}
      {pool.is_weekly && isSiteCommissioner(user) && (
        <form
          action={setWeeklyRepeats.bind(null, poolId, !pool.weekly_repeats)}
          className="flex items-center justify-between gap-4 border-y border-slate-200 py-3"
        >
          <p className="text-[15px] text-slate-700">
            {pool.weekly_repeats
              ? "Next week's game opens by itself the morning after this one ends."
              : "This is the last one. Next week won't open by itself."}
          </p>
          <SubmitButton>{pool.weekly_repeats ? "Stop repeating" : "Keep it going"}</SubmitButton>
        </form>
      )}

      {(isCommish || pool.winner_user_id || pool.scratched) && locked && gameList.length > 0 && (
        <div>
          {pool.winner_user_id || winnerNames.length > 0 ? (
            <Card>
              <p className="text-sm">
                <span className="font-semibold">
                  {winnerNames.length > 1 ? "Co-winners: " : "Winner: "}
                  {winnerNames.length > 0
                    ? winnerNames.join(", ")
                    : (board.find((r) => r.user_id === pool.winner_user_id)?.display_name ?? "Player")}
                </span>
                <span className="text-slate-500">
                  {" "}· +{pool.winner_points} pts{winnerNames.length > 1 ? " each" : ""} on the lifetime board
                </span>
              </p>
                  {isCommish && pool.auto_award !== undefined && (
                    <form action={undoAward.bind(null, "pickem", poolId)} className="mt-3">
                      <ConfirmButton
                        message="Take the win back? The points come off the board until you award it again."
                        className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                      >
                        Undo
                      </ConfirmButton>
                    </form>
                  )}
            </Card>
          ) : pool.scratched ? (
            <Card>
              <p className="text-sm text-slate-600">
                <span className="font-semibold text-slate-900">Scratched</span> — nobody wins, no points.
              </p>
            </Card>
          ) : (
            allFinal && (
              <Card>
                {settleNote && (
                  <p className="mb-3 text-sm text-slate-600">{settleNote}</p>
                )}
                {board.length > 0 && <form action={awardWinner} className="flex items-center justify-between gap-3">
                  <p className="text-sm text-slate-600">
                    Every game&rsquo;s final. Award{" "}
                    <span className="font-semibold text-slate-900">{leaderNames.join(", ")}</span>{" "}
                    +10 pts{leaderNames.length > 1 ? " each" : ""}?
                  </p>
                  <SubmitButton>Award {leaderNames.length > 1 ? "winners" : "winner"}</SubmitButton>
                </form>}
                <form action={scratchPool} className="mt-2 flex items-center justify-between gap-3">
                  <p className="text-sm text-slate-500">
                    {board.length > 0
                      ? "Or scratch it — nobody wins, no points."
                      : "Nobody made a pick. Scratch it to clear it off the board."}
                  </p>
                  <ConfirmButton
                    message="Scratch this pool? Nobody wins, and it can't be undone."
                    className="shrink-0 rounded-md border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-60"
                  >
                    Scratch pool
                  </ConfirmButton>
                </form>
              </Card>
            )
          )}
        </div>
      )}
    </div>
  );
}
