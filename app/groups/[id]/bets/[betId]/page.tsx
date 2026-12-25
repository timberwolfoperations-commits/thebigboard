import { redirect } from "next/navigation";
import Link from "next/link";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import {
  proposeOutcome,
  approveSettlement,
  disputeBet,
  respondToBet,
  postBetUpdate,
  adminForceSettle,
  adminVoidBet,
  adminResolveDispute,
  type BetDetail,
} from "@/lib/actions";
import { Card, SectionTitle, Field, inputClass, SubmitButton, DangerButton, StatusBadge } from "@/components/ui";
import ShareButton from "@/components/share-button";
import ConfirmButton from "@/components/confirm-button";

export default async function BetPage({
  params,
}: {
  params: Promise<{ id: string; betId: string }>;
}) {
  const { id, betId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/");

  // Load via the same rules as the actions (RLS enforces membership).
  const { data: bet } = await supabase.from("bets").select("*").eq("id", betId).single();
  if (!bet) redirect(`/groups/${id}`);
  const { data: parts } = await supabase
    .from("bet_participants")
    .select("user_id, approved, accepted, profiles(display_name)")
    .eq("bet_id", betId);

  const detail: BetDetail = {
    ...bet,
    participants: ((parts ?? []) as any[]).map((p) => ({
      user_id: p.user_id,
      approved: p.approved,
      accepted: p.accepted,
      display_name: p.profiles?.display_name ?? "Player",
    })),
  };

  const { data: membership } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) redirect("/dashboard");
  const isAdmin = membership.role === "admin";

  const me = detail.participants.find((p) => p.user_id === user.id);
  const isParticipant = !!me;
  const winnerName = detail.participants.find((p) => p.user_id === detail.proposed_winner_id)?.display_name;

  const { data: updateRows } = await supabase
    .from("bet_updates")
    .select("id, body, created_at, profiles(display_name)")
    .eq("bet_id", betId)
    .order("created_at", { ascending: false })
    .limit(50);
  const updates = (updateRows ?? []) as any[];

  const propose = proposeOutcome.bind(null, betId);
  const approve = approveSettlement.bind(null, betId);
  const dispute = disputeBet.bind(null, betId);
  const accept = respondToBet.bind(null, betId, true);
  const decline = respondToBet.bind(null, betId, false);

  const host = (await headers()).get("host") ?? "";
  const proto = host.startsWith("localhost") ? "http" : "https";
  const betInviteUrl = `${proto}://${host}/join/bet/${detail.invite_token}`;
  const forceSettle = adminForceSettle.bind(null, betId);
  const voidBet = adminVoidBet.bind(null, betId);
  const resolveDispute = adminResolveDispute.bind(null, betId);
  const postUpdate = postBetUpdate.bind(null, betId);

  return (
    <div className="space-y-6">
      <Link href={`/groups/${id}`} className="text-sm text-slate-500 underline-offset-4 hover:underline">
        ← Back to group
      </Link>

      <Card>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-display text-3xl font-bold uppercase leading-none tracking-wide">{detail.title}</h1>
          <StatusBadge status={detail.status} />
        </div>
        {detail.description && <p className="mt-2 text-sm text-slate-600">{detail.description}</p>}
        <p className="mt-3 text-sm text-slate-500">
          {detail.points} points · settles {detail.settle_date}
          {detail.lock_at && (
            <>
              {" · "}
              {new Date(detail.lock_at).getTime() <= Date.now() ? (
                <span className="font-semibold text-red-600">locked</span>
              ) : (
                <span>
                  locks{" "}
                  <span className="font-semibold">
                    {new Date(detail.lock_at).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                      weekday: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}{" "}
                    ET
                  </span>
                </span>
              )}
            </>
          )}
        </p>
        {detail.status === "pending" && (
          <div className="mt-4">
            <ShareButton
              text={`${detail.title}: ${detail.points} pts on the line. Who's in?`}
              url={betInviteUrl}
            />
            <p className="mt-2 text-xs text-slate-500">
              They&rsquo;ll see the bet first and join in one tap.
            </p>
          </div>
        )}

        <div className="mt-4">
          <SectionTitle>In the bet</SectionTitle>
          <div className="space-y-1">
            {detail.participants.map((p) => (
              <div key={p.user_id} className="flex items-center justify-between text-sm">
                <span className={p.user_id === user.id ? "font-semibold" : ""}>
                  {p.display_name}
                  {p.user_id === user.id && <span className="text-xs text-slate-500"> (you)</span>}
                </span>
                {detail.status === "pending" && (
                  <span className={p.accepted ? "text-green-700" : "text-slate-500"}>
                    {p.accepted ? "✓ in" : "… hasn't accepted"}
                  </span>
                )}
                {detail.status === "awaiting" && (
                  <span className={p.approved ? "text-green-700" : "text-slate-500"}>
                    {p.approved ? "✓ approved" : "… waiting"}
                  </span>
                )}
                {detail.status === "settled" && detail.proposed_winner_id === p.user_id && (
                  <span className="font-display text-sm font-bold uppercase tracking-wider text-accent">Winner</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* ---- updates: shared log ------------------------------------------ */}
      <div>
        <SectionTitle>Updates</SectionTitle>
        <div className="space-y-2">
          {isParticipant && (
            <Card>
              <form action={postUpdate} className="flex gap-2">
                <input
                  name="body"
                  maxLength={500}
                  required
                  placeholder="Log today's steps, talk your trash…"
                  className={`${inputClass} flex-1`}
                />
                <SubmitButton>Post</SubmitButton>
              </form>
            </Card>
          )}
          {updates.length === 0 ? (
            <Card>
              <p className="text-sm text-slate-500">No updates yet. First one sets the tone.</p>
            </Card>
          ) : (
            updates.map((u: any) => (
              <Card key={u.id}>
                <p className="text-sm">
                  <span className="font-semibold">{u.profiles?.display_name ?? "Player"}</span>{" "}
                  <span className="text-xs text-slate-500">
                    {new Date(u.created_at).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </p>
                <p className="mt-1 text-sm text-slate-700">{u.body}</p>
              </Card>
            ))
          )}
        </div>
      </div>

      {/* ---- pending: waiting for everyone to accept ----------------------- */}
      {detail.status === "pending" && me && !me.accepted && (
        <Card className="border-amber-200 bg-amber-50">
          <SectionTitle>You&rsquo;re invited</SectionTitle>
          {detail.lock_at && new Date(detail.lock_at).getTime() <= Date.now() ? (
            <p className="text-sm text-slate-600">
              This bet locked before everyone accepted — it&rsquo;s dead. Ask{" "}
              {detail.participants.find((p) => p.user_id === detail.created_by)?.display_name ?? "the commish"}{" "}
              to set a new one.
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                {detail.participants.find((p) => p.user_id === detail.created_by)?.display_name ?? "Someone"}{" "}
                wants you in this bet. Accept and it&rsquo;s on — the bet goes live once everyone&rsquo;s in.
              </p>
              <div className="mt-3 flex gap-2">
                <form action={accept}>
                  <SubmitButton>Accept the bet</SubmitButton>
                </form>
                <form action={decline}>
                  <button className="rounded-full border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-600 hover:border-slate-400">
                    Decline
                  </button>
                </form>
              </div>
            </>
          )}
        </Card>
      )}

      {/* ---- settlement: participants ------------------------------------ */}
      {isParticipant && (detail.status === "open" || detail.status === "awaiting") && (
        <Card>
          <SectionTitle>Settle it</SectionTitle>
          <form action={propose} className="flex flex-wrap items-end gap-3">
            <Field label={detail.status === "awaiting" ? "Change proposed winner" : "Who won?"}>
              <select name="winner_id" required className={inputClass} defaultValue={detail.proposed_winner_id ?? ""}>
                <option value="" disabled>Pick…</option>
                {detail.participants.map((p) => (
                  <option key={p.user_id} value={p.user_id}>{p.display_name}</option>
                ))}
              </select>
            </Field>
            <SubmitButton>{detail.status === "awaiting" ? "Update proposal" : "Propose winner"}</SubmitButton>
          </form>
          <p className="mt-2 text-xs text-slate-500">
            Proposing resets everyone&rsquo;s approval. The bet settles when every participant approves.
          </p>
        </Card>
      )}

      {isParticipant && detail.status === "awaiting" && !me?.approved && (
        <Card className="border-amber-200 bg-amber-50">
          <p className="text-sm font-semibold">
            {winnerName} was proposed as the winner. Agree?
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <form action={approve}><SubmitButton>✓ Yes, they won</SubmitButton></form>
            <form action={dispute}><DangerButton>That&rsquo;s not right</DangerButton></form>
          </div>
        </Card>
      )}

      {isParticipant && detail.status === "awaiting" && me?.approved && (
        <Card>
          <p className="text-sm text-slate-600">
            You approved{winnerName ? ` ${winnerName}` : ""}. Waiting on{" "}
            {detail.participants.filter((p) => !p.approved).length} more.
          </p>
          <form action={dispute} className="mt-3">
            <DangerButton>Actually, dispute this</DangerButton>
          </form>
        </Card>
      )}

      {detail.status === "disputed" && (
        <Card className="border-red-200 bg-red-50">
          <p className="text-sm font-semibold text-red-800">This bet is disputed.</p>
          <p className="mt-1 text-sm text-red-700">
            {isAdmin
              ? "As admin, pick the winner below to resolve it."
              : "A group admin will sort it out."}
          </p>
          {isAdmin && (
            <form action={resolveDispute} className="mt-3 flex flex-wrap items-end gap-3">
              <Field label="Winner">
                <select name="winner_id" required className={inputClass} defaultValue="">
                  <option value="" disabled>Pick…</option>
                  {detail.participants.map((p) => (
                    <option key={p.user_id} value={p.user_id}>{p.display_name}</option>
                  ))}
                </select>
              </Field>
              <SubmitButton>Resolve</SubmitButton>
            </form>
          )}
        </Card>
      )}

      {detail.status === "settled" && winnerName && (
        <Card className="border-accent/40 bg-orange-50">
          <p className="font-display text-2xl font-bold uppercase leading-none tracking-wide">
            {winnerName} <span className="text-accent">takes {detail.points} pts</span>
          </p>
          <div className="mt-3">
            <ShareButton
              label="Rub it in"
              text={`It's official: ${winnerName} won "${detail.title}" and takes ${detail.points} pts.`}
              url={`${proto}://${host}/groups/${id}/bets/${betId}`}
            />
          </div>
        </Card>
      )}

      {/* ---- admin tools -------------------------------------------------- */}
      {isAdmin && (detail.status === "open" || detail.status === "awaiting" || detail.status === "pending") && (
        <Card>
          <SectionTitle>Admin</SectionTitle>
          <div className="flex flex-wrap items-end gap-4">
            {detail.status !== "pending" && (
              <form action={forceSettle} className="flex flex-wrap items-end gap-3">
                <Field label="Force winner">
                  <select name="winner_id" required className={inputClass} defaultValue="">
                    <option value="" disabled>Pick…</option>
                    {detail.participants.map((p) => (
                      <option key={p.user_id} value={p.user_id}>{p.display_name}</option>
                    ))}
                  </select>
                </Field>
                <ConfirmButton message="Settle this bet now, without everyone's sign-off?">Force settle</ConfirmButton>
              </form>
            )}
            <form action={voidBet}>
              <ConfirmButton
                message="Void this bet? Nobody gets the points, and it can't be undone."
                className="rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
              >
                Void bet
              </ConfirmButton>
            </form>
          </div>
        </Card>
      )}
    </div>
  );
}
