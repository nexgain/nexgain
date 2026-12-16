// Supabase Edge Function: the daily business health check. Runs the shared
// insights engine (_shared/ai/insights.ts) and saves what it finds into the
// ai_insights table, which the Dashboard, Analytics page and AI Assistant read.
// Urgent findings are also sent to the owner's Notifications, once each.
//
// Called by:
//   1. The timer (pg_cron, once a day) with header x-cron-secret: checks every business.
//   2. The app ("Refresh" on the AI Assistant), with the owner's login: checks their business only.
//
// POST {} -> 200 { businesses, insights }
//
// Setup: deploy as "ai-insights" with "Verify JWT" OFF (the timer has no login;
// the password or the owner's login is checked below). Secret: AI_INSIGHTS_CRON_SECRET.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { adminDb, CORS, env, ownerBusinessId, reply } from '../_shared/connections.ts';
import { bookingInsights, type BookingRow } from '../_shared/ai/booking-insights.ts';
import { HOSPITALITY_CHECKS, hospitalityInsights } from '../_shared/ai/hospitality.ts';
import { loadHospitalityData } from '../_shared/ai/hospitality-data.ts';
import { LEISURE_CHECKS, leisureInsights } from '../_shared/ai/leisure.ts';
import { loadLeisureData } from '../_shared/ai/leisure-data.ts';
import { realEstateHealthCheck } from '../_shared/ai/realestate.ts';
import { loadRealEstateData } from '../_shared/ai/realestate-data.ts';
import { ecommerceHealthCheck } from '../_shared/ai/ecommerce.ts';
import { loadEcommerceData } from '../_shared/ai/ecommerce-data.ts';
import { deliveryHealthCheck } from '../_shared/ai/delivery.ts';
import { loadDeliveryData } from '../_shared/ai/delivery-data.ts';
import { runHealthCheck } from '../_shared/ai/insights.ts';
import { loadRetailData } from '../_shared/ai/retail-data.ts';
import { retailInsights } from '../_shared/ai/retail-insights.ts';
import { loadSnapshot } from '../_shared/ai/snapshot.ts';
import type { Insight, InsightArea } from '../_shared/ai/types.ts';

/** Which notification type (and so which Notifications filter) an urgent insight goes under. */
const NOTIFICATION_TYPE: Record<InsightArea, string> = {
  finance: 'ai_alert_finance',
  spending: 'ai_alert_finance',
  jobs: 'ai_alert_jobs',
  team: 'ai_alert_team',
};

type ExistingRow = { id: string; key: string; status: string; notified_at: string | null };

/** NexGain Bookings businesses only: no-shows, cancellations, booking revenue and quiet days. */
async function bookingChecks(db: SupabaseClient, businessId: string): Promise<Insight[]> {
  const { data: business } = await db.from('businesses').select('system_type, timezone, currency').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'bookings') return [];
  const { data, error } = await db
    .from('bookings')
    .select('status, price, starts_at, ends_at, cancelled_by, service_name')
    .eq('business_id', businessId)
    .gte('starts_at', new Date(Date.now() - 60 * 86_400_000).toISOString())
    .lte('starts_at', new Date().toISOString())
    .limit(5000);
  if (error) {
    console.warn('Could not load bookings for the health check:', error.message);
    return [];
  }
  return bookingInsights((data ?? []) as BookingRow[], {
    timeZone: (business.timezone as string) || 'Australia/Brisbane',
    currency: String(business.currency ?? 'AUD').slice(0, 3).toUpperCase(),
  });
}

/** NexGain Retail shops only: reorders, slow stock, best sellers, margins, sell-outs, stock loss, cost rises, staff and busy times. */
async function retailChecks(db: SupabaseClient, businessId: string): Promise<Insight[]> {
  const data = await loadRetailData(db, businessId);
  return data ? retailInsights(data) : [];
}

/**
 * NexGain Hospitality: only the System 1 checks that make sense for a cafe or
 * restaurant (no jobs, quotes or "update your quote prices"). Its money-in
 * insights (card payouts vs sales, delivery share, card fees) are worked out
 * in the app, and overdue invoices get their own notification each morning
 * (see 20261129000000_hospitality_invoices.sql).
 */
// (The list lives in _shared/ai/hospitality.ts, so the AI chat uses the same one.)

/** Checks one business and brings its ai_insights rows up to date. Returns how many it found. */
async function checkBusiness(db: SupabaseClient, businessId: string, ownerId: string | null) {
  const snapshot = await loadSnapshot(db, businessId);
  if (!snapshot) return 0;
  const { data: system } = await db.from('businesses').select('system_type').eq('id', businessId).maybeSingle();
  const hospitality = system?.system_type === 'hospitality';
  const leisure = system?.system_type === 'leisure';
  // NexGain Real Estate: the general checks that fit an agent or agency, plus its own
  // (leads, slow listings, fees, settlements, contracts, arrears, commission, spending).
  const realEstateData = system?.system_type === 'realestate' ? await loadRealEstateData(db, businessId) : null;
  // NexGain Delivery & Logistics: failed deliveries, loss-making clients, fuel per drop, timesheets, fleet, fines.
  const deliveryData = system?.system_type === 'delivery' ? await loadDeliveryData(db, businessId) : null;
  // NexGain E-commerce: fast sellers, low / expiring / dead stock, supplier price rises, fees, shipping, top customers, ads.
  const ecommerceData = system?.system_type === 'ecommerce' ? await loadEcommerceData(db, businessId) : null;
  const allChecks = runHealthCheck(snapshot);
  const serviceChecks = ecommerceData
    ? ecommerceHealthCheck(allChecks, ecommerceData, new Date())
    : deliveryData
    ? deliveryHealthCheck(allChecks, deliveryData, new Date())
    : realEstateData
    ? realEstateHealthCheck(allChecks, realEstateData, new Date(), snapshot)
    : allChecks.filter((i) => (!hospitality || HOSPITALITY_CHECKS.has(i.check)) && (!leisure || LEISURE_CHECKS.has(i.check)));
  // Leisure venues: quiet days with high wages, best / worst sales types, spend per guest, holidays coming up.
  const leisureData = leisure ? await loadLeisureData(db, businessId, snapshot) : null;
  // Cafes and restaurants: supplier price rises, spending vs sales, best / slow sellers, margin and wages.
  const hospitalityData = hospitality ? await loadHospitalityData(db, businessId, snapshot) : null;
  const found = [
    ...serviceChecks,
    ...(await bookingChecks(db, businessId)),
    ...(await retailChecks(db, businessId)),
    ...(hospitalityData ? hospitalityInsights(hospitalityData, snapshot) : []),
    ...(leisureData ? leisureInsights(leisureData, snapshot) : []),
  ];
  const nowIso = new Date().toISOString();

  const { data: existingData, error: readError } = await db
    .from('ai_insights')
    .select('id, key, status, notified_at')
    .eq('business_id', businessId)
    .in('status', ['active', 'dismissed']);
  if (readError) throw new Error(readError.message);
  const existing = new Map((existingData as ExistingRow[]).map((r) => [r.key, r]));

  // Save what was found (a dismissed insight stays dismissed while the problem lasts).
  const rows = found.map((i: Insight) => ({
    business_id: businessId,
    key: i.key,
    check_name: i.check,
    area: i.area,
    severity: i.severity,
    placements: i.placements,
    title: i.title,
    summary: i.summary,
    suggestion: i.suggestion,
    estimated_saving: i.estimatedSaving,
    related: i.related,
    metrics: i.metrics,
    status: existing.get(i.key)?.status === 'dismissed' ? 'dismissed' : 'active',
    last_seen_at: nowIso,
    resolved_at: null,
  }));
  if (rows.length > 0) {
    const { error } = await db.from('ai_insights').upsert(rows, { onConflict: 'business_id,key' });
    if (error) throw new Error(error.message);
  }

  // Problems that have gone away are marked resolved (kept for history).
  const foundKeys = new Set(found.map((i) => i.key));
  const gone = [...existing.values()].filter((r) => !foundKeys.has(r.key)).map((r) => r.id);
  if (gone.length > 0) {
    const { error } = await db.from('ai_insights').update({ status: 'resolved', resolved_at: nowIso }).in('id', gone);
    if (error) throw new Error(error.message);
  }

  // Urgent, new and not dismissed: tell the owner once.
  const toNotify = found.filter(
    (i) => i.placements.includes('notification') && !existing.get(i.key)?.notified_at && existing.get(i.key)?.status !== 'dismissed',
  );
  if (ownerId && toNotify.length > 0) {
    const { error } = await db.from('notifications').insert(
      toNotify.map((i) => ({
        business_id: businessId,
        recipient_id: ownerId,
        audience: 'owner',
        type: NOTIFICATION_TYPE[i.area],
        title: i.title,
        summary: i.summary,
        body: `${i.summary}\n\nSuggested fix: ${i.suggestion}`,
        details: [
          { label: 'Found by', value: 'NexGain AI health check' },
          ...(i.estimatedSaving ? [{ label: 'Estimated saving', value: `$${i.estimatedSaving.toFixed(2)}` }] : []),
        ],
      })),
    );
    if (error) console.warn('Could not send AI alerts:', error.message);
    else {
      await db
        .from('ai_insights')
        .update({ notified_at: nowIso })
        .eq('business_id', businessId)
        .in('key', toNotify.map((i) => i.key));
    }
  }
  return found.length;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();

  try {
    const cronSecret = req.headers.get('x-cron-secret');
    if (cronSecret) {
      // The daily timer: every business, one at a time (one failing doesn't stop the rest).
      if (cronSecret !== env('AI_INSIGHTS_CRON_SECRET')) return reply(401, { error: 'Wrong password.' });
      const { data: businesses, error } = await db.from('businesses').select('id, owner_id');
      if (error) throw new Error(error.message);
      let insights = 0;
      for (const b of businesses ?? []) {
        try {
          insights += await checkBusiness(db, b.id as string, (b.owner_id as string | null) ?? null);
        } catch (e) {
          console.warn(`Health check failed for a business:`, e instanceof Error ? e.message : e);
        }
      }
      return reply(200, { businesses: businesses?.length ?? 0, insights });
    }

    // The owner pressing Refresh: their own business only.
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(401, { error: 'not_owner', message: 'Only business owners can run the health check.' });
    const { data: owner } = await db.from('businesses').select('owner_id').eq('id', businessId).maybeSingle();
    const insights = await checkBusiness(db, businessId, (owner?.owner_id as string | null) ?? null);
    return reply(200, { businesses: 1, insights });
  } catch (e) {
    console.warn('Health check failed:', e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed', message: "The health check couldn't run. Please try again." });
  }
});
