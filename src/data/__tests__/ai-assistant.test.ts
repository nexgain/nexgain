// The AI Assistant's tools and health check, tested on SAMPLE data only
// (src/data/ai-sample-data.ts). Nothing here touches the real database.
import { describe, expect, it } from '@jest/globals';

import { buildSampleSnapshot } from '@/data/ai-sample-data';

import { resolvePeriod } from '../../../supabase/functions/_shared/ai/dates';
import { runHealthCheck } from '../../../supabase/functions/_shared/ai/insights';
import { rosterReply } from '../../../supabase/functions/_shared/ai/roster';
import { runTool, TRANSACTIONS_NOT_CONNECTED } from '../../../supabase/functions/_shared/ai/tools';
import { cleanMerchantName, matchesSupplier } from '../../../supabase/functions/_shared/ai/transactions';
import type { Transaction } from '../../../supabase/functions/_shared/ai/types';

// Tuesday 10 November 2026, 10am in Brisbane.
const NOW = new Date('2026-11-10T00:00:00Z');
const sample = buildSampleSnapshot(NOW);
const tool = (name: string, input: Record<string, unknown> = {}) =>
  runTool(sample, name, input, NOW).result as Record<string, any>;
const sum = (list: Transaction[]) => Math.round(list.reduce((t, x) => t + x.amount, 0) * 100) / 100;

describe('messy bank names', () => {
  it('cleans them up into supplier names', () => {
    expect(cleanMerchantName('BUNNINGS 6342 CAPALABA')).toBe('Bunnings');
    expect(cleanMerchantName('VISA DEBIT PURCHASE CARD 4587 BUNNINGS WAREHOUSE 2210 CANNON HILL')).toBe('Bunnings');
    expect(cleanMerchantName('REECE PLUMBING 0331 MURARRIE QLD')).toBe('Reece');
    expect(cleanMerchantName('SQ *BAYSIDE LABOUR HIRE 5521')).toBe('Bayside Labour Hire');
    expect(cleanMerchantName("EFTPOS JOE'S CAFE 1234 BRISBANE QLD")).toBe("Joe's Cafe");
  });

  it('matches suppliers loosely', () => {
    const t = { merchant: null, rawMerchant: 'BUNNINGS 6342 CAPALABA' };
    expect(matchesSupplier(t, 'Bunnings')).toBe(true);
    expect(matchesSupplier(t, 'bunnings warehouse')).toBe(true);
    expect(matchesSupplier(t, 'Bunings')).toBe(true); // a typo
    expect(matchesSupplier(t, 'Reece')).toBe(false);
  });
});

describe('dates in plain English (Brisbane time)', () => {
  it('understands last month, this week, since July and the financial year', () => {
    expect(resolvePeriod('last_month', NOW)).toMatchObject({ start: '2026-10-01', end: '2026-11-01', label: 'October 2026' });
    expect(resolvePeriod('this_week', NOW)).toMatchObject({ start: '2026-11-09', end: '2026-11-11' });
    expect(resolvePeriod('since:2026-07-01', NOW)).toMatchObject({ start: '2026-07-01', end: '2026-11-11' });
    expect(resolvePeriod('this_financial_year', NOW)).toMatchObject({ start: '2026-07-01', end: '2026-11-11' });
    expect(resolvePeriod('last_financial_year', NOW)).toMatchObject({ start: '2025-07-01', end: '2026-07-01' });
    expect(resolvePeriod('next tuesday', NOW)).toBeNull();
  });

  it("uses Brisbane's date even when it's still yesterday in UTC", () => {
    // 11pm UTC on 9 Nov is already 9am on 10 Nov in Brisbane.
    expect(resolvePeriod('today', new Date('2026-11-09T23:00:00Z'))).toMatchObject({ start: '2026-11-10' });
  });
});

describe('the questions owners ask', () => {
  it('"How much did I spend at Bunnings last month?"', () => {
    const r = tool('get_spend_by_supplier', { supplier: 'bunnings', period: 'last_month' });
    const expected = sample.transactions.filter((t) => t.rawMerchant.includes('BUNNINGS') && t.date.startsWith('2026-10'));
    expect(r.supplier).toBe('Bunnings');
    expect(r.period).toBe('October 2026');
    expect(r.total).toBe(sum(expected));
    expect(r.purchases).toBe(expected.length);
    // ...compared with September, for "X% more than September".
    const sept = sample.transactions.filter((t) => t.rawMerchant.includes('BUNNINGS') && t.date.startsWith('2026-09'));
    expect(r.compared_with).toMatchObject({ period: 'September 2026', total: sum(sept) });
    expect(r.compared_with.change_percent).toBeCloseTo(((sum(expected) - sum(sept)) / sum(sept)) * 100, 0);
  });

  it('"What did I spend on fuel this week?"', () => {
    const r = tool('get_spend_by_supplier', { category: 'fuel', period: 'this_week' });
    const expected = sample.transactions.filter((t) => t.category === 'Fuel' && t.date >= '2026-11-09' && t.date <= '2026-11-10');
    expect(expected.length).toBeGreaterThan(0);
    expect(r.total).toBe(sum(expected));
    expect(r.transactions.every((t: any) => t.supplier === 'Ampol')).toBe(true);
  });

  it('"Who\'s my biggest supplier this year?"', () => {
    const r = tool('get_spending_trends', { group_by: 'supplier', period: 'this_year' });
    expect(r.groups[0].name).toBe('Bunnings');
    expect(r.groups[0].total).toBeGreaterThan(r.groups[1].total);
  });

  it('"How much did job #4521 cost me in materials?"', () => {
    const jobs = tool('search_jobs', { query: '#4521' });
    expect(jobs.count).toBe(1);
    expect(jobs.jobs[0]).toMatchObject({ title: 'House Wash', quote_number: 'Q-4521', address: '24 Ocean Dr, Wellington Point' });
    const r = tool('get_spend_by_supplier', { job_id: jobs.jobs[0].id, category: 'materials' });
    expect(r.total).toBe(86.4);
    expect(r.purchases).toBe(1);
  });

  it('"Have material costs increased?"', () => {
    const r = tool('get_spending_trends', { group_by: 'category', category: 'materials', period: 'last_month' });
    expect(r.groups[0].name).toBe('Materials');
    expect(r.groups[0].change_percent).toBeGreaterThan(10);
    // Materials rises come from the same product costing more (receipts), not total spending.
    const found = runHealthCheck(sample, NOW);
    expect(found.some((i) => i.check === 'spending_category_increase' && i.metrics.category === 'Materials')).toBe(false);
    const insight = found.find((i) => i.check === 'product_price_increase');
    expect(insight?.title).toMatch(/chlorine 20 litre up 20%/i);
    expect(insight?.suggestion).toMatch(/compare another supplier/i);
  });

  it('finds overdue invoices and unstaffed jobs, with cards that open the real screens', () => {
    expect(tool('search_invoices', { status: 'overdue' })).toMatchObject({ count: 2, total: 2035 });
    expect(tool('search_jobs', { unassigned_only: true }).jobs[0].title).toBe('House Wash');
    const shown = runTool(sample, 'show_cards', { cards: [{ type: 'job', id: 'sample-job-4521' }, { type: 'invoice', id: 'nope' }] }, NOW);
    expect(shown.cards).toEqual([expect.objectContaining({ type: 'job', reference: 'Q-4521', title: 'House Wash', staffNames: [] })]);
    expect(shown.result).toEqual({ shown: 1, not_found: 1 });
  });

  it('never throws on bad input', () => {
    expect(tool('search_jobs', { period: 'whenever' }).error).toMatch(/couldn't understand the period/);
    expect(tool('no_such_tool').error).toMatch(/Unknown tool/);
  });
});

describe('the business health check', () => {
  const insights = runHealthCheck(sample, NOW);
  const find = (check: string) => insights.find((i) => i.check === check);

  it('spots problems across the whole business, each with a fix', () => {
    const job = find('jobs_without_staff');
    expect(job?.title).toBe('Job tomorrow at 24 Ocean Dr, Wellington Point has no one on it');
    expect(job?.severity).toBe('high');
    expect(find('overdue_invoices')?.title).toBe('2 invoices overdue ($2,035.00)');
    expect(find('late_payers')?.title).toBe('Lee Property Group often pays late');
    expect(find('quotes_not_followed_up')?.summary).toMatch(/Q-4530 for Lee Property Group was sent 5\+ days ago/);
    expect(find('schedule_clash')?.title).toMatch(/^Mia Chen is double-booked/);
    expect(find('revenue_drop')?.title).toBe('Revenue down 59.1% in October 2026');
    expect(find('completed_jobs_not_invoiced')?.title).toBe('1 finished job not invoiced ($1,100.00)');
    for (const i of insights) expect(i.suggestion.length).toBeGreaterThan(20);
  });

  it('finds the spending problems in the sample transactions', () => {
    expect(find('same_item_costs_more')?.title).toBe('"Pressure washer detergent 20L" from Bunnings costs 17% more');
    expect(find('recurring_costs')?.title).toBe('2 regular monthly charges ($119.00 a month)');
    expect(find('job_costs_eating_margin')?.title).toBe('Costs used 93% of Deck restore');
    expect(find('unusual_spending')?.title).toBe('Unusual payment: $1,850.00 at Total Tools');
  });

  it('sends each insight to the right place', () => {
    // Urgent: Dashboard + AI Assistant attention list, and a notification.
    expect(find('jobs_without_staff')?.placements).toEqual(['attention', 'notification']);
    // Money: also on the Analytics page.
    expect(find('overdue_invoices')?.placements).toEqual(['attention', 'analytics', 'notification']);
    // Lower priority: Dashboard "Other Insights" (and Analytics, for money).
    expect(find('recurring_costs')?.placements).toEqual(['other', 'analytics']);
    // Most urgent first.
    expect(insights[0].severity).toBe('high');
    expect(insights[insights.length - 1].severity).toBe('low');
  });
});

describe('before the Transactions page exists', () => {
  const noBank = { ...buildSampleSnapshot(NOW), transactions: [], transactionsConnected: false, purchases: [] };

  it('says so politely instead of erroring', () => {
    for (const name of ['search_transactions', 'get_spend_by_supplier', 'get_spending_trends']) {
      expect(runTool(noBank, name, { supplier: 'bunnings', group_by: 'supplier' }, NOW).result).toEqual({
        connected: false,
        message: TRANSACTIONS_NOT_CONNECTED,
      });
    }
    expect(TRANSACTIONS_NOT_CONNECTED).toBe("Your Transactions page isn't connected yet, so I can't see spending data.");
  });

  it('skips the spending checks quietly and still runs the rest', () => {
    const found = runHealthCheck(noBank, NOW);
    expect(found.some((i) => i.area === 'spending')).toBe(false);
    expect(found.some((i) => i.check === 'overdue_invoices')).toBe(true);
  });

  it('copes with a brand-new business with no data at all', () => {
    const empty = { ...noBank, invoices: [], quotes: [], jobs: [], clients: [], employees: [], shifts: [] };
    expect(runHealthCheck(empty, NOW)).toEqual([]);
    expect(runTool(empty, 'get_revenue_and_profit', { period: 'last_month', group_by: 'month' }, NOW).result).toMatchObject({
      revenue: 0,
      profit: 0,
    });
  });
});

describe('"Roster staff" on a job card', () => {
  it('lists everyone who could go on the job, free people first', () => {
    const a = rosterReply(sample, 'sample-job-4521', NOW);
    expect(a.text).toBe(
      'Who do you want to roster on House Wash (Q-4521), 11 Nov 2026, 8:00 am–11:00 am? Tick the people below, or choose All employees.',
    );
    expect(a.roster?.options.map((o) => o.name)).toEqual(['Jake Wilson', 'Mia Chen']);
    expect(a.roster?.preselected).toEqual([]);
  });

  it('shows who is busy at that time', () => {
    const busyDay = {
      ...sample,
      shifts: [...sample.shifts, { id: 'x', date: '2026-11-11', start: '07:00', end: '09:00', employeeIds: ['sample-emp-mia'], jobId: null, jobType: 'Office clean', location: '' }],
    };
    const a = rosterReply(busyDay, 'sample-job-4521', NOW);
    expect(a.roster?.options.find((o) => o.name === 'Mia Chen')?.busy).toBe('Busy 07:00–09:00 (Office clean)');
    // Free people come first.
    expect(a.roster?.options[0].name).toBe('Jake Wilson');
  });

  it("won't roster on finished or missing jobs", () => {
    expect(rosterReply(sample, 'sample-job-deck', NOW)).toEqual({ text: "Deck restore (Q-4498) has already finished, so there's no one to roster." });
    expect(rosterReply(sample, 'no-such-job', NOW).roster).toBeUndefined();
    expect(rosterReply({ ...sample, employees: [] }, 'sample-job-4521', NOW).text).toMatch(/don't have any team members yet/);
  });
});

describe('the whole bank account (search_bank_account)', () => {
  const bank = (input: Record<string, unknown> = {}) => tool('search_bank_account', input);

  it('sees money in as well as money out, and leaves transfers out of the totals', () => {
    const all = bank();
    expect(all.money_in).toBe(2750);
    expect(all.money_in_count).toBe(2);
    // Every purchase plus the typed-in hose reel, but not the $2,500 transfer to savings.
    expect(all.money_out).toBe(Math.round((sum(sample.transactions) + 330) * 100) / 100);
    expect(all.net).toBe(Math.round((all.money_in - all.money_out) * 100) / 100);
    expect(all.transactions.some((t: any) => t.category === 'Transfers')).toBe(false);
    expect(bank({ include_transfers: true }).transactions.some((t: any) => t.description === 'TRANSFER TO SAVINGS 9921')).toBe(true);
  });

  it('answers "biggest deposit" and "most expensive" by sorting on size', () => {
    expect(bank({ direction: 'in', sort: 'biggest' }).transactions[0]).toMatchObject({ direction: 'in', amount: 1650, supplier: 'Lee Property Group' });
    expect(bank({ direction: 'out', sort: 'biggest', limit: 1 }).transactions[0]).toMatchObject({ direction: 'out', amount: 1850 });
  });

  it('knows which purchases are missing a receipt (over $82.50, not wages or transfers)', () => {
    // The $1,850 pressure washer is the biggest purchase but has its receipt, so it's not listed.
    const missing = bank({ receipt: 'missing', sort: 'biggest', limit: 50 });
    const amounts = missing.transactions.map((t: any) => t.amount);
    expect(amounts).not.toContain(1850);
    expect(amounts).toEqual([...amounts].sort((a: number, b: number) => b - a));
    expect(missing.transactions.every((t: any) => t.receipt === 'missing' && t.amount > 82.5 && t.direction === 'out')).toBe(true);
    expect(missing.missing_receipts).toBe(missing.count);
    // The top ones are shown as cards straight away (no extra show_cards step for the AI).
    const outcome = runTool(sample, 'search_bank_account', { receipt: 'missing', sort: 'biggest' }, NOW);
    expect(outcome.cards?.map((c) => c.id)).toEqual(missing.transactions.slice(0, 3).map((t: any) => t.id));
    expect(runTool(sample, 'search_bank_account', { direction: 'in' }, NOW).cards ?? []).toEqual([]);
    expect(bank({ min_amount: 1800, direction: 'out' }).transactions[0]).toMatchObject({ amount: 1850, receipt: 'attached' });
    expect(bank({ direction: 'in' }).transactions.every((t: any) => t.receipt === 'not_needed')).toBe(true);
    // The typed-in hose reel ($330) has no receipt.
    expect(bank({ query: 'hose reel' }).transactions[0]).toMatchObject({ account: 'Added by you', receipt: 'missing' });
  });

  it('filters by period and supplier, and shows balances', () => {
    const lastMonth = bank({ period: 'last_month', direction: 'in' });
    expect(lastMonth.transactions.map((t: any) => t.amount)).toEqual([1100]);
    expect(bank({ supplier: 'bunnings', direction: 'out' }).count).toBeGreaterThan(0);
    expect(tool('get_bank_accounts').accounts).toEqual([{ name: 'CommBank Business Transaction', number: '•••• 4321', balance: 12840.55, currency: 'AUD' }]);
  });

  it('shows money-in cards, and says so when no bank is connected', () => {
    const card = runTool(sample, 'show_cards', { cards: [{ type: 'transaction', id: 'sample-in-1' }] }, NOW).cards?.[0];
    expect(card).toMatchObject({ type: 'transaction', amount: 1650, direction: 'in' });
    const empty = { ...sample, bank: { connected: false, accounts: [], items: [] } };
    expect(runTool(empty, 'search_bank_account', {}, NOW).result).toEqual({ connected: false, message: TRANSACTIONS_NOT_CONNECTED });
  });
});
