import { NextResponse } from "next/server";
import { syncNfl } from "@/lib/nfl-sync";
import { syncMlb } from "@/lib/mlb-sync";
import { syncCfb } from "@/lib/cfb-sync";
import { syncCbb } from "@/lib/cbb-sync";
import { createServiceClient } from "@/lib/supabase/service";
import { sweepAllTables } from "@/lib/poker/server";
import { sweepAutoAwards } from "@/lib/auto-award";
import { sweepWeekly } from "@/lib/weekly";
import { sweepPoolPushes } from "@/lib/pool-push";

// One cron job for every sport. Vercel Hobby allows a single daily cron,
// so this runs NFL then MLB in one pass. Same CRON_SECRET auth as the
// per-sport routes; those keep working for manual per-sport triggers.
//
// The poker clock rides this same 15-minute tick (cron-job.org only
// calls this route): the sweep applies timeout check-or-folds and
// deals due hands. It runs in its own try/catch — a poker hiccup must
// never fail the score syncs, so its summary (or error) just rides
// along in the response. /api/poker/tick remains for manual poking.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 500 });
  }

  const url = new URL(req.url);
  const provided =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    url.searchParams.get("secret");
  if (provided !== secret) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const nfl = await syncNfl();
    const mlb = await syncMlb();
    const cfb = await syncCfb();
    const cbb = await syncCbb();
    let poker: unknown;
    try {
      poker = await sweepAllTables(createServiceClient(), new Date());
    } catch (e: any) {
      poker = { error: e?.message ?? "poker sweep failed" };
    }
    // Finished pools crown their own winner. Before the pushes, so the
    // "you won" tap goes out on this same tick. Same fail-soft rule.
    let autoAward: unknown;
    try {
      autoAward = await sweepAutoAwards(createServiceClient(), new Date());
    } catch (e: any) {
      autoAward = { error: e?.message ?? "auto-award sweep failed" };
    }
    // The Weekly opens its next week. Fail-soft like the rest.
    let weekly: unknown;
    try {
      weekly = await sweepWeekly(createServiceClient(), new Date());
    } catch (e: any) {
      weekly = { error: e?.message ?? "weekly sweep failed" };
    }
    // Pool push (phase 1) rides the same tick: missing-picks reminders
    // and pool-final results for pick'em. Same fail-soft rule as poker,
    // plus sweepPoolPushes itself swallows per-pool errors — and a
    // not-yet-run migration 030 just makes it a quiet no-op.
    let poolPush: unknown;
    try {
      poolPush = await sweepPoolPushes(createServiceClient(), new Date());
    } catch (e: any) {
      poolPush = { error: e?.message ?? "pool push sweep failed" };
    }
    return NextResponse.json({ ok: true, nfl, mlb, cfb, cbb, poker, autoAward, weekly, poolPush });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? "sync failed" }, { status: 500 });
  }
}
