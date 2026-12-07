import { describe, expect, it, jest } from '@jest/globals';

import { buildSampleSnapshot } from '@/data/ai-sample-data';

import { feesFor, moneyFor, realEstateInsights, rentStatusOf, runRealEstateTool, type RealEstateData, type ReListing } from '../../../../supabase/functions/_shared/ai/realestate';
import { agentPay, commissionsInPeriod, minimumEarningsCheck } from '../data/agent-pay';
import { agentStats, commissionState } from '../data/agent-stats';
import { calendarItems } from '../screens/event-screens';
import { listingsFor } from '../screens/listing-list-screen';
import { agencyShareIn, feeFor, feesIn, filterListings, financialYearRange, gstInFee, isActive, leadsToCall, rentStatus, splitFee } from '../data/numbers';
import { commissionOnlyProblem, needsAgent, workerGroupOf, type Agent, type Commission, type Lead, type Listing, type Rental } from '../data/realestate';
import { scheduleOf } from '../screens/my-shifts-screen';
import type { RosterShift } from '@/data/shifts';
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const listing = (over: Partial<Listing>): Listing => ({
  id: 'l1', agentId: null, address: '12 Smith St', suburb: 'Ashgrove', state: 'QLD', postcode: '4060', propertyType: 'House',
  beds: 4, baths: 2, cars: 2, priceText: '', priceLow: null, priceHigh: null, stage: 'listed', vendorName: 'Jo Vendor', vendorPhone: '', vendorEmail: '',
  enquiries: 0, offers: 0, note: '', listedOn: null, financeDate: null, settlementDate: null, salePrice: null, feePercent: 2.2, feeAmount: null, gstAmount: null,
  settledAt: null, createdAt: '2026-11-01T00:00:00Z', listingType: 'sale', landSize: '', description: '', photos: [], contractDate: null, weeklyRent: null,
  leaseStart: null, leaseEnd: null, feeType: 'percent', feeFlat: null, secondAgentId: null, secondAgentShare: 50,
  approvalStatus: 'approved', rejectionReason: '', submittedAt: null, history: [], ...over,
});
const agent = (over: Partial<Agent>): Agent => ({ id: 'a1', employeeId: 'e1', name: 'Sam Agent', email: '', phone: '', role: 'Sales agent', payType: 'commission', splitPercent: 40, retainerWeekly: 0,
  workerGroup: 'agent', licenceNumber: 'L1', experienceMonths: 24, baseSalaryAnnual: 0,
  retainerMode: 'on_top', tiers: [], leaseBonus: 0, managementBonus: 0, coLicenceOk: true, coExperienceOk: true, coAgreementOk: true, coAgreementPath: null, needsReview: false, active: true, ...over });
const commission = (over: Partial<Commission>): Commission => ({
  id: 'c1', listingId: 'l1', rentalId: null, kind: 'sale', agentRole: 'listing', payableOn: '2026-12-03', agentId: 'a1', payType: 'commission', salePrice: 1_120_000, feeAmount: 24_640, splitPercent: 40, agentAmount: 9_856, agencyAmount: 14_784,
  status: 'ready', payPeriodStart: null, payRunId: null, createdAt: '2026-12-01T00:00:00Z', ...over,
});

describe('commission maths (the example from the brief)', () => {
  it('$1,120,000 × 2.2% = $24,640; 40% to the agent = $9,856; the agency keeps $14,784', () => {
    const fee = feeFor(1_120_000, 2.2);
    expect(fee).toBe(24_640);
    expect(splitFee(fee, 40)).toEqual({ agent: 9_856, agency: 14_784 });
  });
  it('the fee includes GST: GST = fee ÷ 11 (none when not registered)', () => {
    expect(gstInFee(24_640, true)).toBe(2_240);
    expect(gstInFee(24_640, false)).toBe(0);
  });
  it('rounds to cents', () => {
    expect(feeFor(845_500, 2.35)).toBe(19_869.25);
    expect(splitFee(19_869.25, 45)).toEqual({ agent: 8_941.16, agency: 10_928.09 });
  });
});

describe('fees earned', () => {
  const settled = listing({ id: 'l1', stage: 'settled', salePrice: 1_120_000, feeAmount: 24_640, settlementDate: '2026-12-03' });
  const other = listing({ id: 'l2', stage: 'settled', salePrice: 700_000, feeAmount: 15_400, settlementDate: '2026-11-20' });
  it('solo: the whole fee of sales settled in the period', () => {
    expect(feesIn([settled, other, listing({ id: 'l3' })], '2026-12-01', '2027-01-01')).toEqual({ total: 24_640, sales: 1 });
  });
  it('agency: the agency share (the whole fee when no agent was on it)', () => {
    expect(agencyShareIn([settled, other], [commission({})], '2026-11-01', '2027-01-01')).toEqual({ total: 14_784 + 15_400, fees: 40_040, sales: 2 });
  });
  it('financial year runs July to June', () => {
    expect(financialYearRange(new Date(2026, 11, 6)).start).toBe('2026-07-01');
    expect(financialYearRange(new Date(2027, 1, 6)).end).toBe('2027-07-01');
  });
});

describe('listings filters', () => {
  const list = [
    listing({ id: 'a', stage: 'appraisal', address: '1 Oak Ave' }),
    listing({ id: 'b', stage: 'under_offer', address: '2 Elm St', agentId: 'a1' }),
    listing({ id: 'c', stage: 'withdrawn', address: '3 Pine Rd' }),
  ];
  it('All hides withdrawn; a stage pill shows only that stage', () => {
    expect(filterListings(list, '', 'all').map((l) => l.id)).toEqual(['a', 'b']);
    expect(filterListings(list, '', 'under_offer').map((l) => l.id)).toEqual(['b']);
  });
  it('Active = listed, under offer or under contract', () => {
    const more = [...list, listing({ id: 'd', stage: 'settling' }), listing({ id: 'e', stage: 'settled' })];
    expect(filterListings(more, '', 'active').map((l) => l.id)).toEqual(['b', 'd']);
  });
  it('filters by agent and searches the agent’s name', () => {
    expect(filterListings(list, '', 'all', 'a1').map((l) => l.id)).toEqual(['b']);
    expect(filterListings(list, 'sam', 'all', 'all', [agent({})]).map((l) => l.id)).toEqual(['b']);
  });
});

describe('leads and rentals', () => {
  const lead = (id: string, nextFollowUp: string | null, status: Lead['status'] = 'new'): Lead => ({
    id, agentId: null, listingId: null, name: id, phone: '', email: '', kind: 'buyer', wants: '', status, followUpDays: 3, nextFollowUp, lastContactedAt: null, notes: '', createdAt: '',
  });
  it('leads to call: open and due today or earlier, oldest first', () => {
    const due = leadsToCall([lead('later', '2026-12-09'), lead('today', '2026-12-06'), lead('overdue', '2026-12-01'), lead('won', '2026-12-01', 'won')], '2026-12-06');
    expect(due.map((l) => l.id)).toEqual(['overdue', 'today']);
  });
  const rental = (over: Partial<Rental>): Rental => ({
    id: 'r', agentId: null, address: '4/18 Hill St', suburb: '', landlordName: '', tenantName: 'Tia', tenantPhone: '', tenantEmail: '', weeklyRent: 650,
    leaseStart: null, leaseEnd: null, paidTo: '2026-12-06', vacant: false, notes: '', ...over,
  });
  it('rent arrears: whole weeks behind × weekly rent', () => {
    expect(rentStatus(rental({}), '2026-12-06').state).toBe('paid');
    expect(rentStatus(rental({ paidTo: '2026-11-26' }), '2026-12-06')).toEqual({ state: 'arrears', daysBehind: 10, owing: 1_300 });
    expect(rentStatus(rental({ vacant: true }), '2026-12-06').state).toBe('vacant');
  });
});

describe('agent pay (payroll)', () => {
  const week = { start: new Date(2026, 11, 7), end: new Date(2026, 11, 14) };
  const inPayroll = commission({ status: 'in_payroll', payPeriodStart: '2026-12-07' });
  it('commission only: just the commission added to this pay period', () => {
    const pay = agentPay(agent({}), week, 1, [inPayroll, commission({ id: 'c2', status: 'ready' })], () => '12 Smith St');
    expect(pay.total).toBe(9_856);
    expect(pay.lines).toEqual([{ kind: 'commission', label: 'Commission – 12 Smith St', hours: 0, percent: 40, amount: 9_856 }]);
    expect(pay.replacesWage).toBe(true);
  });
  it('retainer + commission: retainer × weeks plus the commission', () => {
    const pay = agentPay(agent({ payType: 'retainer', retainerWeekly: 1_000 }), { start: week.start, end: new Date(2026, 11, 21) }, 2, [inPayroll]);
    expect(pay.retainer).toBe(2_000);
    expect(pay.total).toBe(11_856);
  });
  it('retainer as a draw: only commission above the retainer is paid on top', () => {
    const pay = agentPay(agent({ payType: 'retainer', retainerWeekly: 1_000, retainerMode: 'draw' }), week, 1, [inPayroll]);
    expect(pay.offset).toBe(1_000);
    expect(pay.total).toBe(9_856); // the retainer counts towards the commission
    const quiet = agentPay(agent({ payType: 'retainer', retainerWeekly: 1_000, retainerMode: 'draw' }), week, 1, []);
    expect(quiet.total).toBe(1_000); // no commission: still the retainer
  });
  it('salary / wage only: keeps their usual pay, plus any bonus approved', () => {
    const bonus = commission({ id: 'b1', kind: 'lease_bonus', agentRole: 'bonus', agentAmount: 250, status: 'in_payroll', payPeriodStart: '2026-12-07' });
    const pay = agentPay(agent({ payType: 'wage' }), week, 1, [bonus], () => '4/18 Hill St');
    expect(pay.replacesWage).toBe(false);
    expect(pay.lines[0]!.label).toBe('New lease bonus – 4/18 Hill St');
    expect(pay.total).toBe(250);
  });
  it('commission in a different pay period is not paid twice', () => {
    expect(commissionsInPeriod('a1', { start: new Date(2026, 11, 14), end: new Date(2026, 11, 21) }, [inPayroll])).toEqual([]);
  });
});

describe('AI lookups', () => {
  const snapshot = buildSampleSnapshot();
  const re: RealEstateData = {
    businessId: 'b', gstRegistered: true, mode: 'agency', defaultFeePercent: 2.2, defaultSplitPercent: 40,
    listings: [
      { ...listing({ id: 'l1', stage: 'settled', salePrice: 1_120_000, feeAmount: 24_640, gstAmount: 2_240, settlementDate: '2026-12-03', agentId: 'a1' }) } as unknown as ReListing,
    ],
    leads: [], events: [],
    rentals: [{ id: 'r', agentId: null, address: '4/18 Hill St', suburb: '', tenantName: 'Tia', weeklyRent: 650, leaseEnd: null, paidTo: '2026-11-26', vacant: false }],
    agents: [{ id: 'a1', employeeId: 'e1', name: 'Sam Agent', role: 'Sales agent', payType: 'commission', splitPercent: 40, retainerWeekly: 0, active: true }],
    commissions: [{ id: 'c1', listingId: 'l1', agentId: 'a1', salePrice: 1_120_000, feeAmount: 24_640, splitPercent: 40, agentAmount: 9_856, agencyAmount: 14_784, status: 'ready', payPeriodStart: null }],
  };
  const dec = { start: '2026-12-01', end: '2027-01-01' };
  it('fees: total, GST, agent commission and the agency share', () => {
    expect(feesFor(re, dec)).toEqual({ sales: 1, fees: 24_640, gst: 2_240, agent_commission: 9_856, business_share: 14_784 });
    expect(moneyFor(re, snapshot, dec).income).toBe(14_784);
    expect(moneyFor({ ...re, mode: 'solo' }, snapshot, dec).income).toBe(24_640);
  });
  it('rentals in arrears and the agents lookup', () => {
    expect(rentStatusOf(re.rentals[0], '2026-12-06')).toEqual({ state: 'arrears', days_behind: 10, owing: 1_300 });
    const r = runRealEstateTool(re, snapshot, 'realestate_agents', { period: 'month:2026-12' }, new Date('2026-12-06T00:00:00Z')).result as { agents: { commission_earned: number; commission_ready_to_pay: number }[] };
    expect(r.agents[0].commission_earned).toBe(9_856);
    expect(r.agents[0].commission_ready_to_pay).toBe(9_856);
  });
  it('solo agents have no agents or rentals lookups', () => {
    const r = runRealEstateTool({ ...re, mode: 'solo' }, snapshot, 'realestate_rentals', {}).result as { error?: string };
    expect(r.error).toBeTruthy();
  });
});

describe('agent dashboard numbers', () => {
  const sold = listing({ id: 's1', agentId: 'a1', stage: 'settled', salePrice: 1_120_000, feeAmount: 24_640, contractDate: '2026-12-02', settlementDate: '2027-01-20' });
  const old = listing({ id: 's2', agentId: 'a1', stage: 'settled', salePrice: 700_000, feeAmount: 15_400, contractDate: '2026-08-10', settlementDate: '2026-09-15' });
  const shared = listing({ id: 's3', agentId: 'a2', secondAgentId: 'a1', stage: 'under_offer' });
  const leased = listing({ id: 'r1', agentId: 'a1', listingType: 'lease', stage: 'leased', weeklyRent: 650 });
  const forLease = listing({ id: 'r2', agentId: 'a1', listingType: 'lease', stage: 'for_lease' });
  const comms = [
    commission({ id: 'p', listingId: 's1', status: 'pending', payableOn: '2027-01-20' }),
    commission({ id: 'r', listingId: 's2', status: 'ready', payableOn: '2026-09-15', agentAmount: 6_160 }),
    commission({ id: 'x', listingId: 's2', status: 'paid', payableOn: '2026-09-15', agentAmount: 100 }),
  ];
  const st = agentStats({ listings: [sold, old, shared, leased, forLease], commissions: comms }, 'a1', { today: new Date(2026, 11, 7), fyStart: new Date(2026, 6, 1), approved: () => false });
  it('active includes listings they share as the second agent; sold by month and year; lease counts', () => {
    expect(st.active.map((l) => l.id)).toEqual(['s3']);
    expect(st.soldMonth.map((l) => l.id)).toEqual(['s1']);
    expect(st.soldYear.map((l) => l.id)).toEqual(['s1', 's2']);
    expect([st.forLease.length, st.leased.length]).toEqual([1, 1]);
  });
  it('commission: pending settlement and payable are owed; paid this year', () => {
    expect(st.pendingTotal).toBe(9_856);
    expect(st.owedTotal).toBe(6_160);
    expect(st.owedAllTotal).toBe(16_016);
    expect(st.paidYearTotal).toBe(100);
    expect(commissionState(commission({ status: 'in_payroll' }), () => true)).toBe('paid');
  });
  it('commission-only minimum earnings test (threshold set by the owner)', () => {
    const check = minimumEarningsCheck(agent({}), [commission({ status: 'paid', payableOn: '2026-08-01', agentAmount: 10_000 })], new Date(2026, 6, 1), 60_000, new Date(2026, 11, 28));
    expect(check?.below).toBe(true);
    expect(minimumEarningsCheck(agent({}), [], new Date(2026, 6, 1), null)).toBeNull();
    expect(minimumEarningsCheck(agent({ payType: 'contractor' }), [], new Date(2026, 6, 1), 60_000)).toBeNull();
  });
});

describe('schedule', () => {
  it('settlement dates from sold listings appear on the calendar (once)', () => {
    const sold = listing({ id: 's1', stage: 'settled', settlementDate: '2027-01-20', address: '12 Smith St' });
    const items = calendarItems([], [sold, listing({ id: 'l2' })], () => undefined);
    expect(items.map((x) => [x.day, x.title])).toEqual([['2027-01-20', 'Settlement – 12 Smith St']]);
    const booked = calendarItems([{ id: 'e', agentId: null, listingId: 's1', kind: 'settlement', title: '', startsAt: new Date(2027, 0, 20, 10).toISOString(), endsAt: null, notes: '', done: false, groupsCount: null }], [sold], () => '12 Smith St');
    expect(booked).toHaveLength(1);
  });
});

describe('Home tiles open only their own listings', () => {
  const today = new Date(2026, 11, 15);
  const all = [
    listing({ id: 'forSale', stage: 'listed' }),
    listing({ id: 'offer', stage: 'under_offer' }),
    listing({ id: 'contract', stage: 'settling' }),
    listing({ id: 'soldDec', stage: 'settled', contractDate: '2026-12-03', salePrice: 900_000, feeAmount: 19_800 }),
    listing({ id: 'soldNov', stage: 'settled', contractDate: '2026-11-20', salePrice: 700_000, feeAmount: 15_400 }),
    listing({ id: 'soldLastFy', stage: 'settled', contractDate: '2026-05-01' }),
    listing({ id: 'rent', listingType: 'lease', stage: 'for_lease' }),
    listing({ id: 'let', listingType: 'lease', stage: 'leased' }),
  ];
  const ids = (k: Parameters<typeof listingsFor>[0]) => listingsFor(k, all, today).map((l) => l.id);
  it('sold this month only shows what sold this month; this year only this financial year', () => {
    expect(ids('sold_month')).toEqual(['soldDec']);
    expect(ids('sold_year')).toEqual(['soldDec', 'soldNov']);
  });
  it('active, under offer, under contract, for lease and leased each show only theirs', () => {
    expect(ids('active')).toEqual(['forSale', 'offer', 'contract']);
    expect(ids('under_offer')).toEqual(['offer']);
    expect(ids('contract')).toEqual(['contract']);
    expect(ids('for_lease')).toEqual(['rent']);
    expect(ids('leased')).toEqual(['let']);
  });
});

describe('AI insights for a real estate business', () => {
  const now = new Date('2026-12-15T00:00:00Z');
  const base: RealEstateData = { businessId: 'b', gstRegistered: true, mode: 'solo', defaultFeePercent: 2.2, defaultSplitPercent: 40, listings: [], leads: [], events: [], rentals: [], agents: [], commissions: [] };
  const L = (over: Partial<ReListing>) => ({ ...listing({}), photos: undefined, ...over }) as unknown as ReListing;
  it('finds settlements this week, contracts past finance, old appraisals and listings without photos', () => {
    const found = realEstateInsights({
      ...base,
      listings: [
        L({ id: 's', stage: 'settled', feeAmount: 20_000, settlementDate: '2026-12-18' }),
        L({ id: 'c', stage: 'settling', financeDate: '2026-12-01' }),
        L({ id: 'a1', stage: 'appraisal', createdAt: '2026-10-01T00:00:00Z' }),
        L({ id: 'a2', stage: 'appraisal', createdAt: '2026-10-05T00:00:00Z' }),
        L({ id: 'p', stage: 'listed', photoCount: 0 }),
      ],
    }, now).map((i) => i.check);
    expect(found).toEqual(expect.arrayContaining(['re_settling_soon', 're_finance_due', 're_appraisals', 're_no_photos']));
  });
  it('fees down a lot on last month', () => {
    const found = realEstateInsights({
      ...base,
      listings: [
        L({ id: 'now', stage: 'settled', feeAmount: 2_000, settlementDate: '2026-12-05' }),
        L({ id: 'before', stage: 'settled', feeAmount: 20_000, settlementDate: '2026-11-05' }),
      ],
    }, now);
    expect(found.find((i) => i.check === 're_fees_down')?.severity).toBe('high');
  });
});

describe('agents and staff (how they work with the agency)', () => {
  it('the 7 options fall into agents (list and sell) and staff', () => {
    expect(['commission', 'retainer', 'salary_commission', 'contractor'].map((p) => workerGroupOf(p as never))).toEqual(['agent', 'agent', 'agent', 'agent']);
    expect(['wage', 'casual', 'trainee'].map((p) => workerGroupOf(p as never))).toEqual(['staff', 'staff', 'staff']);
  });
  it('commission only needs 21+, 12 months’ experience and a licence number', () => {
    const today = new Date(2026, 11, 7);
    const ok = { dateOfBirth: new Date(1990, 0, 1), experienceMonths: 24, licenceNumber: 'L1' };
    expect(commissionOnlyProblem(ok, today)).toBeNull();
    expect(commissionOnlyProblem({ ...ok, dateOfBirth: new Date(2006, 0, 1) }, today)).toMatch(/21 or over/);
    expect(commissionOnlyProblem({ ...ok, experienceMonths: 6 }, today)).toMatch(/12 months/);
    expect(commissionOnlyProblem({ ...ok, licenceNumber: ' ' }, today)).toMatch(/licence/);
    expect(commissionOnlyProblem({ ...ok, experienceMonths: 3 }, today)).toMatch("Choose Retainer + commission instead.");
  });
  it('salary + commission pays the salary each week plus commission; staff keep their usual pay', () => {
    const week = { start: new Date(2026, 11, 7), end: new Date(2026, 11, 14) };
    const c = commission({ status: 'in_payroll', payPeriodStart: '2026-12-07' });
    const pay = agentPay(agent({ payType: 'salary_commission', baseSalaryAnnual: 52_000 }), week, 1, [c]);
    expect(pay.retainer).toBe(1_000);
    expect(pay.total).toBe(10_856);
    expect(pay.lines[0]!.label).toBe('Salary (1 week)');
    expect(agentPay(agent({ payType: 'casual', workerGroup: 'staff' }), week, 1, []).replacesWage).toBe(false);
  });
});

describe('listing approval and agents', () => {
  it('only approved listings are live (Active)', () => {
    expect(isActive(listing({ stage: 'listed' }))).toBe(true);
    expect(isActive(listing({ stage: 'listed', approvalStatus: 'pending' }))).toBe(false);
    expect(isActive(listing({ stage: 'listed', approvalStatus: 'changes_needed' }))).toBe(false);
  });
  it('needs agent: no agent, or the agent left or moved to staff (sold and leased ones stay put)', () => {
    const agents = [agent({ id: 'a1' }), agent({ id: 'gone', active: false }), agent({ id: 'staff', workerGroup: 'staff', payType: 'wage' })];
    const list = [
      listing({ id: 'ok', agentId: 'a1' }),
      listing({ id: 'none', agentId: null }),
      listing({ id: 'left', agentId: 'gone' }),
      listing({ id: 'moved', agentId: 'staff' }),
      listing({ id: 'sold', agentId: null, stage: 'settled' }),
    ];
    expect(needsAgent(list, agents).map((l) => l.id)).toEqual(['none', 'left', 'moved']);
  });
});

describe('staff My Schedule', () => {
  const sh = (id: string, date: string, start = '09:00'): RosterShift => ({ id, date, start, end: '17:00', employeeIds: ['e1'], jobType: 'Shift', location: '', tasks: ['Office'], notes: '' });
  it('today’s shifts, the rest of this week, and later (only their own)', () => {
    const shifts = [sh('t', '2026-12-07'), sh('w', '2026-12-10'), sh('l', '2026-12-20'), sh('past', '2026-12-01'), { ...sh('other', '2026-12-07'), employeeIds: ['e2'] }];
    const s = scheduleOf(shifts, 'e1', new Date(2026, 11, 7, 8));
    expect([s.today.map((x) => x.id), s.week.map((x) => x.id), s.later.map((x) => x.id)]).toEqual([['t'], ['w'], ['l']]);
    expect(scheduleOf([], 'e1', new Date(2026, 11, 7)).today).toEqual([]);
  });
});
