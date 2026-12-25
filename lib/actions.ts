"use server";

import { UserError, dbError } from "@/lib/user-error";
import { parseEastern } from "@/lib/eastern";
import { randomBytes } from "node:crypto";
import { safePath } from "@/lib/safe-path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { GRACE_DAYS, AUTO_SETTLE_DAYS, maxPicksPerGame } from "@/lib/config";
import { MODIFIER_CODES, isModifierCode } from "@/lib/modifiers";
import { ANIMAL_KEYS } from "@/lib/avatar-keys";
import {
  assertCanAdminister,
  assertCanAdministerForGroup,
  assertCanCreate,
  assertCanCreateForGroup,
} from "@/lib/commissioner";

// ------------------------------------------------------------------ helpers

async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");
  return { supabase, user };
}

async function memberRole(
  supabase: Awaited<ReturnType<typeof createClient>>,
  groupId: string,
  userId: string
) {
  const { data } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new UserError("You're not in this group.");
  return data.role as "admin" | "member";
}

export interface BetParticipant {
  user_id: string;
  approved: boolean;
  accepted: boolean;
  display_name: string | null;
}

export interface BetDetail {
  id: string;
  group_id: string;
  title: string;
  description: string | null;
  points: number;
  created_by: string;
  invite_token: string;
  status: "pending" | "open" | "awaiting" | "settled" | "disputed" | "void";
  settle_date: string;
  lock_at: string | null;
  proposed_winner_id: string | null;
  proposed_by: string | null;
  created_at: string;
  participants: BetParticipant[];
}

async function loadBet(betId: string): Promise<BetDetail> {
  const { supabase } = await getUser();
  const { data: bet, error } = await supabase
    .from("bets")
    .select("*")
    .eq("id", betId)
    .single();
  if (error || !bet) throw new UserError("Bet not found.");

  const { data: parts } = await supabase
    .from("bet_participants")
    .select("user_id, approved, accepted, profiles(display_name)")
    .eq("bet_id", betId);

  return {
    ...bet,
    participants: ((parts ?? []) as any[]).map((p) => ({
      user_id: p.user_id,
      approved: p.approved,
      accepted: p.accepted,
      display_name: p.profiles?.display_name ?? "Player",
    })),
  };
}

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10); // YYYY-MM-DD
}

// ------------------------------------------------------------------- groups

export async function createGroup(formData: FormData) {
  const { supabase, user } = await getUser();
  assertCanCreate(user);
  const name = String(formData.get("name") ?? "").trim();
  if (!name) throw new UserError("Give your group a name.");

  const { data, error } = await supabase.rpc("create_group", { p_name: name });
  if (error) throw dbError(error);
  const row = Array.isArray(data) ? data[0] : data;
  redirect(`/groups/${row.new_group_id}`);
}

export async function joinGroup(formData: FormData) {
  const { supabase } = await getUser();
  const token = String(formData.get("token") ?? "").trim();
  if (!token) throw new UserError("Paste an invite link or code.");

  // Accept either a bare token or a full /join/<token> URL.
  const clean = token.includes("/join/")
    ? token.split("/join/")[1].split(/[?#]/)[0]
    : token;

  const { data, error } = await supabase.rpc("join_group_by_token", {
    p_token: clean,
  });
  if (error) throw dbError(error);
  // Someone who tapped a pool link in the chat lands on that pool, not on
  // the group page.
  const to = safePath(String(formData.get("to") ?? ""), "");
  redirect(to.startsWith(`/groups/${data}/`) ? to : `/groups/${data}`);
}

// --------------------------------------------------------------------- bets

export async function createBet(groupId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  await memberRole(supabase, groupId, user.id);

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const rawPoints = parseInt(String(formData.get("points") ?? "10"), 10);
  const points = Math.max(0, Number.isNaN(rawPoints) ? 10 : rawPoints);
  const settleDate = String(formData.get("settle_date") ?? "");
  const lockAtRaw = String(formData.get("lock_at") ?? "").trim();
  const unique = [...new Set(formData.getAll("participants").map(String))];

  if (!title) throw new UserError("Your bet needs a title.");
  if (!settleDate) throw new UserError("Pick a settle date.");
  if (!lockAtRaw) throw new UserError("Pick a lock time.");
  const lockAt = parseEasternLock(lockAtRaw);
  if (unique.length < 1) throw new UserError("A bet needs at least one person in it.");

  // Everyone in the bet must belong to the group.
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id")
    .eq("group_id", groupId);
  const memberIds = new Set((members ?? []).map((m: any) => m.user_id));
  for (const pid of unique) {
    if (!memberIds.has(pid)) throw new UserError("Everyone in a bet must be in the group.");
  }

  const { data: bet, error } = await supabase
    .from("bets")
    .insert({
      group_id: groupId,
      title,
      description,
      points,
      created_by: user.id,
      settle_date: settleDate,
      lock_at: lockAt.toISOString(),
      status: "pending",
      // 12 URL-safe characters — this bet's own invite link.
      invite_token: randomBytes(9).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    })
    .select("id")
    .single();
  if (error) throw dbError(error);

  // The creator proposed it, so they're in. Everyone else gets an invite
  // to accept — nobody is conscripted into a bet.
  const { error: pErr } = await supabase
    .from("bet_participants")
    .insert(unique.map((uid) => ({ bet_id: bet.id, user_id: uid, accepted: uid === user.id })));
  if (pErr) throw dbError(pErr);

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}/bets/${bet.id}`);
}

// Accept a bet invite in one step: joins the group and the bet together,
// landing the newcomer straight in the bet.
export async function acceptBetInvite(token: string) {
  const { supabase } = await getUser();
  const { data, error } = await supabase.rpc("accept_bet_invite", { p_token: token });
  if (error) throw dbError(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new UserError("Invalid invite link.");
  revalidatePath(`/groups/${row.new_group_id}`);
  redirect(`/groups/${row.new_group_id}/bets/${row.new_bet_id}`);
}

// Accept or decline a pending bet invite. Accepting when everyone is in
// flips the bet live; declining removes you (voids the bet if <2 remain).
// Nobody can accept after the bet's lock time — that's what makes live
// bets fair.
export async function respondToBet(betId: string, accept: boolean) {
  const { supabase } = await getUser();
  const { data: bet } = await supabase
    .from("bets")
    .select("group_id, lock_at, status")
    .eq("id", betId)
    .single();
  if (accept && bet?.status === "pending" && bet.lock_at && new Date(bet.lock_at).getTime() <= Date.now()) {
    throw new UserError("This bet locked before everyone accepted.");
  }
  const { error } = await supabase.rpc("respond_to_bet", {
    p_bet_id: betId,
    p_accept: accept,
  });
  if (error) throw dbError(error);
  if (bet) {
    revalidatePath(`/groups/${bet.group_id}`);
    revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
  }
}

// --------------------------------------------------------------- settlement

function assertParticipant(bet: BetDetail, userId: string) {
  if (!bet.participants.some((p) => p.user_id === userId)) {
    throw new UserError("Only people in the bet can do that.");
  }
}

// Any participant proposes who won. Resets everyone's approval switch;
// the proposer auto-approves their own proposal.
export async function proposeOutcome(betId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const bet = await loadBet(betId);
  assertParticipant(bet, user.id);
  if (bet.status !== "open" && bet.status !== "awaiting") {
    throw new UserError("This bet can't be settled right now.");
  }

  const winnerId = String(formData.get("winner_id") ?? "");
  if (!bet.participants.some((p) => p.user_id === winnerId)) {
    throw new UserError("The winner has to be someone in the bet.");
  }

  const { error } = await supabase
    .from("bets")
    .update({
      status: "awaiting",
      proposed_winner_id: winnerId,
      proposed_by: user.id,
    })
    .eq("id", betId);
  if (error) throw dbError(error);

  await supabase
    .from("bet_participants")
    .update({ approved: false })
    .eq("bet_id", betId);
  await supabase
    .from("bet_participants")
    .update({ approved: true })
    .eq("bet_id", betId)
    .eq("user_id", user.id);

  revalidatePath(`/groups/${bet.group_id}`);
  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

// A participant signs off on the proposed winner. Last approval settles it.
export async function approveSettlement(betId: string) {
  const { supabase, user } = await getUser();
  const bet = await loadBet(betId);
  assertParticipant(bet, user.id);
  if (bet.status !== "awaiting") throw new UserError("Nothing to approve right now.");

  const { error } = await supabase
    .from("bet_participants")
    .update({ approved: true })
    .eq("bet_id", betId)
    .eq("user_id", user.id);
  if (error) throw dbError(error);

  const { data: parts } = await supabase
    .from("bet_participants")
    .select("approved")
    .eq("bet_id", betId);

  if (parts && parts.length > 0 && (parts as any[]).every((p) => p.approved)) {
    await supabase.from("bets").update({ status: "settled" }).eq("id", betId);
  }

  revalidatePath(`/groups/${bet.group_id}`);
  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

// "That's not what happened." Pulls the bet off the deadbeat board until
// an admin sorts it out.
export async function disputeBet(betId: string) {
  const { supabase, user } = await getUser();
  const bet = await loadBet(betId);
  assertParticipant(bet, user.id);
  if (bet.status !== "awaiting") throw new UserError("Nothing to dispute right now.");

  const { error } = await supabase
    .from("bets")
    .update({ status: "disputed" })
    .eq("id", betId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${bet.group_id}`);
  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

// A participant posts a text update on the bet — daily steps, a check-in,
// trash talk. Not automated tracking; just a shared log the group can see.
export async function postBetUpdate(betId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const bet = await loadBet(betId);
  assertParticipant(bet, user.id);

  const body = String(formData.get("body") ?? "").trim();
  if (!body) throw new UserError("Write something first.");
  if (body.length > 500) throw new UserError("Keep it under 500 characters.");

  const { error } = await supabase.from("bet_updates").insert({
    bet_id: betId,
    user_id: user.id,
    body,
  });
  if (error) throw dbError(error);

  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

// ------------------------------------------------------------------- admin

async function requireAdmin(groupId: string) {
  const { supabase, user } = await getUser();
  const role = await memberRole(supabase, groupId, user.id);
  if (role !== "admin") throw new UserError("Admins only.");
  // Group-aware: a group admin passes the lockdown inside their own
  // group (the role check above already scoped it to this group).
  assertCanAdministerForGroup(user, role);
  return { supabase, user };
}

export async function adminForceSettle(betId: string, formData: FormData) {
  const bet = await loadBet(betId);
  const { supabase, user } = await requireAdmin(bet.group_id);

  if (bet.status !== "open" && bet.status !== "awaiting" && bet.status !== "disputed") {
    throw new UserError("Only live bets can be force-settled.");
  }
  const winnerId = String(formData.get("winner_id") ?? "");
  if (!bet.participants.some((p) => p.user_id === winnerId)) {
    throw new UserError("The winner has to be someone in the bet.");
  }

  const { error } = await supabase
    .from("bets")
    .update({
      status: "settled",
      proposed_winner_id: winnerId,
      proposed_by: user.id,
    })
    .eq("id", betId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${bet.group_id}`);
  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

export async function adminVoidBet(betId: string) {
  const bet = await loadBet(betId);
  const { supabase } = await requireAdmin(bet.group_id);

  const { error } = await supabase
    .from("bets")
    .update({ status: "void" })
    .eq("id", betId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${bet.group_id}`);
  revalidatePath(`/groups/${bet.group_id}/bets/${betId}`);
}

export async function adminResolveDispute(betId: string, formData: FormData) {
  const bet = await loadBet(betId);
  if (bet.status !== "disputed") throw new UserError("This bet isn't disputed.");
  // Reuse force-settle: an admin's word is final.
  await adminForceSettle(betId, formData);
}

// ------------------------------------------------------------- roster pools
// One flexible pool type for salary-cap player games (MLB showdown, NFL
// dollar-limit weeks, anything). Scoring is formula-as-data on the pool:
// the commish enters raw stats, the app does the math. Same pool type,
// any sport — only the formula changes.

export interface PoolPlayer {
  id: string;
  name: string;
  team: string;
  salary: number;
}

import { parseScoringFormula, type ScoringFormula } from "./config";

// datetime-local has no timezone; every lock in the app is Eastern.
function parseEasternLock(raw: string): Date {
  const d = parseEastern(raw);
  if (!d) throw new UserError("That lock time doesn't parse.");
  return d;
}

// Promote/demote a member of a group — site commissioner ONLY, never
// group-aware: a group admin must not be able to mint other admins.
// This is the revoke valve for the group-admin test: one tap and an
// admin loses their powers in that group. Cannot change your own role.
// Service client: group_members writes go through security-definer
// functions under RLS, so the role change runs here, behind the
// commissioner check above.
export async function setGroupMemberRole(
  groupId: string,
  targetUserId: string,
  role: "admin" | "member",
): Promise<void> {
  const { user } = await getUser();
  assertCanAdminister(user);
  if (targetUserId === user.id) throw new UserError("You can't change your own role.");
  if (role !== "admin" && role !== "member") throw new UserError("That isn't a role.");

  const service = createServiceClient();
  const { data, error } = await service
    .from("group_members")
    .update({ role })
    .eq("group_id", groupId)
    .eq("user_id", targetUserId)
    .select("user_id");
  if (error) throw dbError(error);
  if (!data || data.length === 0) throw new UserError("That player isn't in this group.");

  revalidatePath(`/groups/${groupId}`);
}

async function loadPool(poolId: string) {
  const { supabase } = await getUser();
  const { data: pool, error } = await supabase
    .from("pools")
    .select("*")
    .eq("id", poolId)
    .single();
  if (error || !pool) throw new UserError("Pool not found.");
  return { supabase, pool: pool as any };
}

export async function createPool(groupId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const role = await memberRole(supabase, groupId, user.id);
  assertCanCreateForGroup(user, role);

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const budget = parseInt(String(formData.get("budget") ?? "30"), 10);
  const rosterSize = parseInt(String(formData.get("roster_size") ?? "3"), 10);
  const lockAt = parseEasternLock(String(formData.get("lock_at") ?? ""));
  const scoringFormula = parseScoringFormula(String(formData.get("scoring_formula") ?? ""));

  if (!name) throw new UserError("Give your pool a name.");
  if (!(budget > 0)) throw new UserError("Budget has to be positive.");
  if (!(rosterSize > 0)) throw new UserError("Roster size has to be positive.");
  if (lockAt.getTime() <= Date.now()) throw new UserError("Lock time has to be in the future.");

  const { data, error } = await supabase
    .from("pools")
    .insert({
      group_id: groupId,
      name,
      description,
      budget,
      roster_size: rosterSize,
      lock_at: lockAt.toISOString(),
      scoring_formula: scoringFormula,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error) throw dbError(error);

  // NFL Sunday slate: link the checked games so the pool auto-scores.
  const gameIds = [...new Set(formData.getAll("game_ids").map(String))].filter(Boolean);
  if (gameIds.length > 0) {
    const { error: gErr } = await supabase
      .from("pool_games")
      .insert(gameIds.map((game_id) => ({ pool_id: data.id, game_id })));
    if (gErr) throw dbError(gErr);
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}/pools/${data.id}`);
}

// Commish pulls fresh scores on demand (mid-game). Runs the ESPN sync
// server-side with the service key — the CRON_SECRET never leaves the server.
export async function refreshScores() {
  const { user } = await getUser();
  assertCanAdminister(user);
  const { syncNfl } = await import("./nfl-sync");
  const { syncMlb } = await import("./mlb-sync");
  const { syncCfb } = await import("./cfb-sync");
  const nfl = await syncNfl();
  const mlb = await syncMlb();
  const cfb = await syncCfb();
  revalidatePath("/scoring");
  return {
    games_upserted: nfl.games_upserted + mlb.games_upserted + cfb.games_upserted,
    stat_lines_upserted: nfl.stat_lines_upserted + mlb.stat_lines_upserted,
  };
}

// Commish pastes the player list: one per line, "Name, TEAM, salary".
export async function addPoolPlayers(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("This pool is locked.");
  }

  const raw = String(formData.get("players") ?? "");
  const rows = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(",").map((s) => s.trim());
      if (parts.length < 3)
        throw new UserError(`Can't parse: "${line}" — use Name, TEAM, salary, game.`);
      const salary = parseInt(parts[2], 10);
      if (!parts[0] || !(salary >= 0)) throw new UserError(`Can't parse: "${line}".`);
      // Optional 4th field: which slate game the player is in (1–5).
      // Absent = legacy pool, no game slot.
      let gameNumber: number | null = null;
      if (parts.length >= 4 && parts[3] !== "") {
        gameNumber = parseInt(parts[3], 10);
        if (!Number.isInteger(gameNumber) || gameNumber < 1 || gameNumber > 5) {
          throw new UserError(`Can't parse: "${line}" — game has to be 1–5.`);
        }
      }
      return { pool_id: poolId, name: parts[0], team: parts[1], salary, game_number: gameNumber };
    });
  if (rows.length === 0) throw new UserError("Paste at least one player.");

  const { error } = await supabase.from("pool_players").insert(rows);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// The commish adds one player mid-setup without re-pasting the whole list.
export async function addOnePoolPlayer(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish manages players.");
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("This pool is locked.");
  }

  const name = String(formData.get("name") ?? "").trim();
  const team = String(formData.get("team") ?? "").trim();
  const salary = parseInt(String(formData.get("salary") ?? ""), 10);
  if (!name || !team || !(salary >= 0)) throw new UserError("Need a name, team, and salary.");

  const { error } = await supabase
    .from("pool_players")
    .insert({ pool_id: poolId, name, team, salary });
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// The commish pulls a player pre-lock. Refuses when anyone has already
// picked the player — picks cascade on delete, and silently shrinking a
// friend's entry is worse than refusing. Post-lock stat lines cascade
// too, but pre-lock is the only time this is allowed.
export async function removePoolPlayer(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish manages players.");
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("This pool is locked.");
  }

  const playerId = String(formData.get("player_id") ?? "");
  if (!playerId) throw new UserError("No player selected.");

  const { count } = await supabase
    .from("pool_entry_picks")
    .select("player_id", { count: "exact", head: true })
    .eq("player_id", playerId);
  if ((count ?? 0) > 0) throw new UserError("Someone already picked this player — can't remove them.");

  const { error } = await supabase
    .from("pool_players")
    .delete()
    .eq("id", playerId)
    .eq("pool_id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// The commish taps once on a locked pool: the leaderboard topper gets
// 10 pts + 1 win on the group's lifetime board, same as a bet win.
// One-shot — winner_user_id set means it's done. Ties break to the
// earliest entry; the button names who it'll award before you tap.
export async function awardPoolWinner(poolId: string) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish awards the winner.");
  if (new Date(pool.lock_at).getTime() > Date.now()) throw new UserError("The pool isn't locked yet.");
  if (pool.winner_user_id) throw new UserError("This pool already has a winner.");

  // The winner is the top MODIFIED total (base + modifier bonuses) —
  // the same number the pool page shows. Ties break to the earliest entry.
  const { computeEntryScores } = await import("./pool-scoring");
  const { entries, linkedGames } = await computeEntryScores(supabase, poolId);
  if (linkedGames.some((g) => g.status !== "final")) {
    throw new UserError("Wait until every game is final.");
  }
  const winner = entries[0];
  if (!winner) throw new UserError("No entries to award.");

  // Points are written with the service client: players' own database
  // access can't touch winner columns (migration 035).
  const { error } = await createServiceClient()
    .from("pools")
    .update({ winner_user_id: winner.userId, winner_points: 10 })
    .eq("id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
  revalidatePath(`/groups/${pool.group_id}`);
}

// Pick your roster. Server validates everything — the picker UI is just UX.
export async function submitEntry(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  await memberRole(supabase, pool.group_id, user.id);
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }

  const ids = [...new Set(formData.getAll("players").map(String))].filter(Boolean);
  if (ids.length !== pool.roster_size) {
    throw new UserError(`Pick exactly ${pool.roster_size} players.`);
  }

  const { data: players } = await supabase
    .from("pool_players")
    .select("id, salary, game_number")
    .eq("pool_id", poolId)
    .in("id", ids);
  if (!players || players.length !== ids.length) {
    throw new UserError("One of those players isn't in this pool.");
  }
  const spent = (players as any[]).reduce((s, p) => s + p.salary, 0);
  if (spent > pool.budget) {
    throw new UserError(`That's $${spent} — over the $${pool.budget} cap.`);
  }
  // Pools whose players carry a game slot cap picks per game. The cap
  // is maxPicksPerGame: 1 when the pool has at least as many games as
  // roster spots, more when a shorter slate has to fit the roster
  // (e.g. 5 picks across 4 games caps at 2 per game, so one game
  // doubles up). The distinct game count comes from the pool's whole
  // player list, not just the picked players. Players without a slot
  // (legacy pools) don't take part in the check.
  const gameNumbers = (players as any[])
    .map((p) => p.game_number)
    .filter((g) => g != null);
  if (gameNumbers.length > 0) {
    const { data: poolGameRows } = await supabase
      .from("pool_players")
      .select("game_number")
      .eq("pool_id", poolId)
      .not("game_number", "is", null);
    const distinctGames = new Set(
      ((poolGameRows ?? []) as any[]).map((p) => p.game_number)
    ).size;
    const maxPerGame = maxPicksPerGame(pool.roster_size, distinctGames);
    const perGameCount = new Map<number, number>();
    for (const g of gameNumbers) {
      perGameCount.set(g, (perGameCount.get(g) ?? 0) + 1);
    }
    for (const [, n] of perGameCount) {
      if (n > maxPerGame) {
        throw new UserError(`Pick at most ${maxPerGame} players per game.`);
      }
    }
  }

  // Pools whose players carry a game slot (showdown-style): one modifier
  // per pick, all five used exactly once. Legacy pools (no game slots)
  // skip this entirely — modifiers are never required there.
  const usesModifiers = (players as any[]).some((p) => p.game_number != null);
  const modsByPlayer = new Map<string, string>();
  if (usesModifiers) {
    for (const pid of ids) {
      const m = String(formData.get(`mod_${pid}`) ?? "").trim().toUpperCase();
      if (!m) throw new UserError("Assign a modifier to every pick.");
      if (!isModifierCode(m)) throw new UserError(`Unknown modifier: ${m}.`);
      modsByPlayer.set(pid, m);
    }
    if (modsByPlayer.size !== MODIFIER_CODES.length) {
      throw new UserError("Assign all five modifiers — one per pick.");
    }
    if (new Set(modsByPlayer.values()).size !== MODIFIER_CODES.length) {
      throw new UserError("Each modifier can be used once — assign all five, one per pick.");
    }
  }

  const { data: existing } = await supabase
    .from("pool_entries")
    .select("id")
    .eq("pool_id", poolId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing) throw new UserError("You've already got an entry — delete it to change picks.");

  const { data: entry, error: eErr } = await supabase
    .from("pool_entries")
    .insert({ pool_id: poolId, user_id: user.id })
    .select("id")
    .single();
  if (eErr) throw dbError(eErr);

  const { error: pErr } = await supabase
    .from("pool_entry_picks")
    .insert(ids.map((pid) => ({ entry_id: entry.id, player_id: pid, modifier: modsByPlayer.get(pid) ?? null })));
  if (pErr) {
    await supabase.from("pool_entries").delete().eq("id", entry.id);
    throw dbError(pErr);
  }

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// Change picks before lock: delete your entry, then submit again.
export async function deleteEntry(poolId: string) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked.");
  }
  const { error } = await supabase
    .from("pool_entries")
    .delete()
    .eq("pool_id", poolId)
    .eq("user_id", user.id);
  if (error) throw dbError(error);
  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// Change the setup before anyone's entered (and before lock). Once
// entries exist the setup is frozen — otherwise you'd invalidate picks.
export async function updatePool(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish can edit this.");
  if (new Date(pool.lock_at).getTime() <= Date.now()) {
    throw new UserError("Picks are locked — no more changes.");
  }

  const { count } = await supabase
    .from("pool_entries")
    .select("id", { count: "exact", head: true })
    .eq("pool_id", poolId);
  if ((count ?? 0) > 0) throw new UserError("Entries are in — the setup is frozen now.");

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const budget = parseInt(String(formData.get("budget") ?? "0"), 10);
  const rosterSize = parseInt(String(formData.get("roster_size") ?? "0"), 10);
  const lockAt = parseEasternLock(String(formData.get("lock_at") ?? ""));
  const scoringFormula = parseScoringFormula(String(formData.get("scoring_formula") ?? ""));

  if (!name) throw new UserError("Give your pool a name.");
  if (!(budget > 0)) throw new UserError("Budget has to be positive.");
  if (!(rosterSize > 0)) throw new UserError("Roster size has to be positive.");
  if (lockAt.getTime() <= Date.now()) throw new UserError("Lock time has to be in the future.");

  const { error } = await supabase
    .from("pools")
    .update({
      name,
      description,
      budget,
      roster_size: rosterSize,
      lock_at: lockAt.toISOString(),
      scoring_formula: scoringFormula,
    })
    .eq("id", poolId);
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// Commish enters raw stats per player per game; the app applies the pool's
// scoring formula. Upsert, so re-saving a game just overwrites it. Only
// after lock — no stat lines before first pitch.
export async function enterStatLines(poolId: string, formData: FormData) {
  const { supabase, user } = await getUser();
  const { pool } = await loadPool(poolId);
  const role = await memberRole(supabase, pool.group_id, user.id);
  assertCanAdministerForGroup(user, role);
  if (pool.created_by !== user.id) throw new UserError("Only the commish enters stats.");
  if (new Date(pool.lock_at).getTime() > Date.now()) {
    throw new UserError("Picks aren't locked yet.");
  }
  const formula = (pool.scoring_formula ?? {}) as ScoringFormula;
  const statKeys = Object.keys(formula);
  if (statKeys.length === 0) throw new UserError("This pool has no scoring formula.");

  const gameNumber = Math.max(1, parseInt(String(formData.get("game_number") ?? "1"), 10) || 1);

  const { data: players } = await supabase
    .from("pool_players")
    .select("id")
    .eq("pool_id", poolId);

  const rows = ((players ?? []) as any[])
    .map((p) => {
      const stats: Record<string, number> = {};
      for (const key of statKeys) {
        const raw = formData.get(`stat_${p.id}_${key}`);
        if (raw === null || String(raw).trim() === "") continue;
        const v = parseFloat(String(raw));
        if (!(v >= 0)) throw new UserError("Stats can't be negative.");
        if (v !== 0) stats[key] = v;
      }
      if (Object.keys(stats).length === 0) return null;
      return { pool_id: poolId, player_id: p.id, game_number: gameNumber, stats };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  if (rows.length === 0) throw new UserError("Enter at least one stat.");

  const { error } = await supabase
    .from("pool_stat_lines")
    .upsert(rows, { onConflict: "pool_id,player_id,game_number" });
  if (error) throw dbError(error);

  revalidatePath(`/groups/${pool.group_id}/pools/${poolId}`);
}

// ------------------------------------------- overdue sweep (lazy auto-settle)

// Called when a group page loads. No cron needed: the first visitor after the
// deadline triggers it. Undisputed proposals past AUTO_SETTLE_DAYS settle as
// proposed. Bets nobody proposed stay overdue for the deadbeat board.
export async function settleOverdueBets(groupId: string) {
  const { supabase, user } = await getUser();
  await memberRole(supabase, groupId, user.id);

  const { data } = await supabase
    .from("bets")
    .select("id")
    .eq("group_id", groupId)
    .eq("status", "awaiting")
    .lt("settle_date", daysAgo(AUTO_SETTLE_DAYS))
    .not("proposed_winner_id", "is", null);

  // No revalidatePath here: this runs while the group page renders, where
  // Next.js throws on it. The page reads the bets right after this, so it
  // already shows the settled result. A refused update is fine too: the
  // database (migration 035) holds off until everyone has had time to
  // dispute the proposal.
  for (const b of (data ?? []) as any[]) {
    await supabase
      .from("bets")
      .update({ status: "settled" })
      .eq("id", b.id)
      .eq("status", "awaiting");
  }
}

// ------------------------------------------------------------ profile
// Let a user change their own display name (magic-link sign-ins get the
// email prefix by default). RLS already restricts updates to your own row.
export async function updateDisplayName(formData: FormData) {
  const { supabase, user } = await getUser();
  const name = String(formData.get("display_name") ?? "").trim().slice(0, 40);
  if (!name) throw new UserError("Give yourself a name.");
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: name })
    .eq("id", user.id);
  if (error) throw dbError(error);
  revalidatePath("/profile");
  revalidatePath("/dashboard");
}

// Pick a profile avatar from the curated animal set (empty = initials).
// The key list lives in lib/avatar-keys.ts (pure data, no JSX).
export async function updateAvatar(formData: FormData) {
  const { supabase, user } = await getUser();
  const raw = String(formData.get("animal") ?? "").trim();
  if (raw !== "" && !(ANIMAL_KEYS as readonly string[]).includes(raw)) {
    throw new UserError("Unknown animal.");
  }
  const { error } = await supabase
    .from("profiles")
    .update({ avatar_animal: raw === "" ? null : raw })
    .eq("id", user.id);
  if (error) throw dbError(error);
  revalidatePath("/profile");
}
