// NexGain Real Estate: the business data the AI Assistant reads (listings,
// leads, schedule, rentals, agents and commission). Loaded with the owner's own
// login, so Row Level Security limits it to their business. Returns null for
// any business that isn't a real estate business (or before the database
// update has been run).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { RealEstateData } from './realestate.ts';

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const s = (v: unknown) => (typeof v === 'string' ? v : '');

export async function loadRealEstateData(db: SupabaseClient, businessId: string): Promise<RealEstateData | null> {
  const { data: business } = await db.from('businesses').select('system_type, gst_registered').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'realestate') return null;
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const [settings, listings, leads, events, rentals, agents, commissions] = await Promise.all([
    db.from('re_settings').select('*').eq('business_id', businessId).maybeSingle(),
    db.from('re_listings').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(3000),
    db.from('re_leads').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(3000),
    db.from('re_events').select('*').eq('business_id', businessId).gte('starts_at', since).order('starts_at').limit(1000),
    db.from('re_rentals').select('*').eq('business_id', businessId).limit(5000),
    db.from('re_agents').select('*').eq('business_id', businessId).order('name'),
    db.from('re_commissions').select('*').eq('business_id', businessId).limit(3000),
  ]);
  const err = settings.error ?? listings.error ?? leads.error ?? events.error ?? rentals.error ?? agents.error ?? commissions.error;
  if (err) {
    console.warn('real estate data:', err.message);
    return null;
  }
  const st = settings.data as Row | null;
  return {
    businessId,
    gstRegistered: !!business.gst_registered,
    mode: st?.mode === 'agency' ? 'agency' : 'solo',
    defaultFeePercent: n(st?.default_fee_percent) ?? 2.2,
    defaultSplitPercent: n(st?.default_split_percent) ?? 40,
    listings: ((listings.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      agentId: (r.agent_id as string | null) ?? null,
      address: s(r.address),
      suburb: s(r.suburb),
      propertyType: s(r.property_type),
      beds: n(r.beds),
      baths: n(r.baths),
      stage: s(r.stage),
      priceText: s(r.price_text),
      priceLow: n(r.price_low),
      priceHigh: n(r.price_high),
      vendorName: s(r.vendor_name),
      enquiries: n(r.enquiries) ?? 0,
      offers: n(r.offers) ?? 0,
      note: s(r.note),
      listedOn: (r.listed_on as string | null) ?? null,
      settlementDate: (r.settlement_date as string | null) ?? null,
      salePrice: n(r.sale_price),
      feePercent: n(r.fee_percent),
      feeAmount: n(r.fee_amount),
      gstAmount: n(r.gst_amount),
      settledAt: (r.settled_at as string | null) ?? null,
      listingType: s(r.listing_type) || 'sale',
      weeklyRent: n(r.weekly_rent),
      contractDate: (r.contract_date as string | null) ?? null,
      secondAgentId: (r.second_agent_id as string | null) ?? null,
      photoCount: Array.isArray(r.photos) ? (r.photos as unknown[]).length : 0,
      financeDate: (r.finance_date as string | null) ?? null,
      createdAt: s(r.created_at),
    })),
    leads: ((leads.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      agentId: (r.agent_id as string | null) ?? null,
      name: s(r.name),
      kind: s(r.kind),
      wants: s(r.wants),
      status: s(r.status),
      nextFollowUp: (r.next_follow_up as string | null) ?? null,
      lastContactedAt: (r.last_contacted_at as string | null) ?? null,
    })),
    events: ((events.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      agentId: (r.agent_id as string | null) ?? null,
      listingId: (r.listing_id as string | null) ?? null,
      kind: s(r.kind),
      title: s(r.title),
      startsAt: s(r.starts_at),
      done: !!r.done,
    })),
    rentals: ((rentals.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      agentId: (r.agent_id as string | null) ?? null,
      address: s(r.address),
      suburb: s(r.suburb),
      tenantName: s(r.tenant_name),
      weeklyRent: n(r.weekly_rent) ?? 0,
      leaseEnd: (r.lease_end as string | null) ?? null,
      paidTo: (r.paid_to as string | null) ?? null,
      vacant: !!r.vacant,
    })),
    agents: ((agents.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      employeeId: (r.employee_id as string | null) ?? null,
      name: s(r.name),
      role: s(r.role),
      payType: s(r.pay_type),
      splitPercent: n(r.split_percent) ?? 0,
      retainerWeekly: n(r.retainer_weekly) ?? 0,
      active: r.active !== false,
    })),
    commissions: ((commissions.data ?? []) as Row[]).map((r) => ({
      id: s(r.id),
      listingId: s(r.listing_id),
      kind: s(r.kind) || 'sale',
      agentId: (r.agent_id as string | null) ?? null,
      salePrice: n(r.sale_price) ?? 0,
      feeAmount: n(r.fee_amount) ?? 0,
      splitPercent: n(r.split_percent) ?? 0,
      agentAmount: n(r.agent_amount) ?? 0,
      agencyAmount: n(r.agency_amount) ?? 0,
      status: s(r.status),
      payPeriodStart: (r.pay_period_start as string | null) ?? null,
    })),
  };
}
