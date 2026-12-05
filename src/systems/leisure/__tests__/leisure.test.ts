// NexGain Entertainment & Leisure: venue types, the Home / Sales numbers,
// holidays, links, the bank categories, and the AI's lookups and insights.
// FAKE data only: nothing here touches the real database.
import { describe, expect, it, jest } from '@jest/globals';

import { homeFor } from '@/data/systems';
import type { Sale } from '@/systems/hospitality/data/menu';
import { bookingWords, BOOKING_CATEGORIES, BOOKING_TYPES, findBookingType } from '@/systems/bookings/constants/booking-business-types';
import { cleanSalesTypes, LEISURE_GROUPS, LEISURE_ROLES, LEISURE_TYPES, leisureTypeForIndustry, searchLeisureTypes } from '@/systems/leisure/constants/leisure-types';
import { outgoingsByCategory } from '@/systems/leisure/data/money';
import { leisureCategoryLabel } from '@/systems/leisure/data/labels';
import {
  changeText,
  cleanAmounts,
  expectedWeeklyIncome,
  guestsOf,
  incomeByHour,
  incomeByType,
  paymentSplit,
  peakHour,
  rangeFor,
  rosterCost,
  staffOnAt,
  typeDetail,
  wagesShare,
} from '@/systems/leisure/data/sales';
import { suggestRoles } from '@/components/employee-signup/roles';
import { systemPath } from '@/lib/nav';

import { easterSunday, publicHolidays, upcomingHolidays } from '../../../../supabase/functions/_shared/ai/holidays';
import { leisureInsights, runLeisureTool, type LeisureData } from '../../../../supabase/functions/_shared/ai/leisure';
import { LEISURE_RULES, schemeForSystem } from '../../../../supabase/functions/_shared/ai/sorting';
import type { BusinessSnapshot } from '../../../../supabase/functions/_shared/ai/types';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-router', () => ({ router: {} }));

/** A sale at a time (local), split by sales type. */
const sale = (id: string, when: Date, lines: [string, number][], extra: Partial<Sale> = {}): Sale => ({
  id,
  soldAt: when.toISOString(),
  source: 'sale',
  note: '',
  total: lines.reduce((t, [, a]) => t + a, 0),
  lines: lines.map(([type, amount]) => ({ menuItemId: null, name: type, category: type, quantity: 1, unitPrice: amount, unitCost: null })),
  ...extra,
});

describe('venue types (constants/leisure-types.ts)', () => {
  it('has every type the owner asked for, grouped, each with sales types and roster areas', () => {
    const ids = LEISURE_TYPES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(LEISURE_TYPES).toHaveLength(20);
    for (const t of LEISURE_TYPES) {
      expect(t.salesTypes.length).toBeGreaterThanOrEqual(3);
      expect(t.areas.length).toBeGreaterThanOrEqual(3);
      if (!t.other) expect(LEISURE_GROUPS).toContain(t.group);
    }
    expect(LEISURE_TYPES.find((t) => t.id === 'bowling')!.salesTypes).toEqual(['Lane hire', 'Shoe hire', 'Arcade cards & games', 'Food & drinks', 'Parties & groups', 'Merch']);
    expect(LEISURE_TYPES.find((t) => t.id === 'arcade')!.salesTypes).toEqual(['Game cards & credits', 'Prize redemption', 'Food & drinks', 'Parties']);
  });

  it('searches by name and words, and always offers "Other – enter my own"', () => {
    expect(searchLeisureTypes('tenpin').map((t) => t.id)).toEqual(['bowling', 'other-leisure']);
    expect(searchLeisureTypes('golf').map((t) => t.id)).toEqual(expect.arrayContaining(['driving-range', 'mini-golf', 'golf-simulator']));
    expect(searchLeisureTypes('').length).toBe(LEISURE_TYPES.length);
    expect(leisureTypeForIndustry('Bowling alley')?.id).toBe('bowling');
  });

  it('cleans the sales types: trimmed, no blanks or repeats', () => {
    expect(cleanSalesTypes([' Lane hire ', '', 'lane hire', 'Parties'])).toEqual(['Lane hire', 'Parties']);
  });

  it('suggests venue roles to staff joining', () => {
    expect(suggestRoles('Bowling alley', 'Entertainment & Leisure')).toEqual(LEISURE_ROLES);
    expect(LEISURE_ROLES).toEqual(expect.arrayContaining(['Lane attendant', 'Party host', 'Duty manager', 'Instructor / Guide']));
  });
});

describe('Home and Sales numbers', () => {
  const day = (h: number) => new Date(2026, 11, 3, h, 15);
  const sales = [
    sale('1', day(11), [['Lane hire', 60], ['Shoe hire', 12]], { guests: 4, payment: 'card' }),
    sale('2', day(19), [['Lane hire', 120], ['Food & drinks', 48]], { guests: 6, payment: 'cash' }),
    sale('3', day(19), [['Parties & groups', 300]], { guests: 10, payment: 'card' }),
    sale('4', new Date(2026, 11, 3, 23, 59), [['Food & drinks', 100]], { source: 'day' }),
  ];

  it('splits income by sales type, biggest first, with paid invoices as their own row', () => {
    const rows = incomeByType(sales, ['Lane hire', 'Shoe hire', 'Arcade cards & games', 'Food & drinks', 'Parties & groups'], 250);
    expect(rows.map((r) => [r.name, r.amount])).toEqual([
      ['Parties & groups', 300],
      ['Party & group invoices', 250],
      ['Lane hire', 180],
      ['Food & drinks', 148],
      ['Shoe hire', 12],
      ['Arcade cards & games', 0],
    ]);
    const lanes = rows.find((r) => r.name === 'Lane hire')!;
    expect(lanes).toMatchObject({ count: 2, guests: 10, busiestHour: 19, share: 20 });
    expect(typeDetail(lanes)).toBe('2 sales · avg $90 · 10 guests · busiest 7 pm');
    expect(typeDetail(rows.find((r) => r.name === 'Parties & groups')!)).toBe('1 booking · avg $300 · 10 guests · busiest 7 pm');
  });

  it('works out guests, spend per guest and card vs cash', () => {
    expect(guestsOf(sales)).toEqual({ guests: 20, spendPerGuest: 27 });
    expect(paymentSplit(sales)).toEqual({ card: 372, cash: 168, other: 0, unknown: 100 });
  });

  it('finds the busiest hour (end-of-day totals have no time)', () => {
    const hours = incomeByHour(sales);
    expect(hours[19]).toBe(468);
    expect(hours[23]).toBe(0);
    expect(peakHour(hours)).toBe(19);
    expect(peakHour(Array(24).fill(0))).toBeNull();
  });

  it('counts staff rostered at an hour, and estimates wages (contractors left out)', () => {
    const shifts = [
      { date: '2026-12-03', start: '17:00', end: '23:00', employeeIds: ['a'] },
      { date: '2026-12-03', start: '18:00', end: '22:00', employeeIds: ['b'] },
      { date: '2026-12-03', start: '09:00', end: '15:00', employeeIds: ['c'] },
    ];
    expect(staffOnAt(shifts, '2026-12-03', 19)).toBe(2);
    const employees = [
      { id: 'a', payRate: 30, payType: 'hourly' as const, employmentType: 'Casual' },
      { id: 'b', payRate: 52_000, payType: 'salary' as const, employmentType: 'Salary' },
      { id: 'c', payRate: 50, payType: 'hourly' as const, employmentType: 'Contractor' },
    ];
    expect(rosterCost(shifts, employees)).toEqual({ hours: 16, cost: 1180, unknownRate: 0 });
    expect(wagesShare(350, 1000)).toBe(35);
    expect(wagesShare(350, 0)).toBeNull();
  });

  it('compares with the period before, and knows what a usual week brings in', () => {
    const now = new Date(2026, 11, 3, 12);
    const today = rangeFor('today', now);
    expect(today.previous.start.getDate()).toBe(26);
    expect(rangeFor('week', now).start.getDay()).toBe(1);
    expect(changeText(110, 100)).toBe('+10%');
    expect(changeText(100, 0)).toBeNull();
    const lastMonth = [sale('w1', new Date(2026, 10, 10, 12), [['Lane hire', 400]]), sale('w2', new Date(2026, 10, 20, 12), [['Lane hire', 400]])];
    expect(expectedWeeklyIncome(lastMonth, now)).toBe(200);
  });

  it('refuses to save nothing, and keeps only real amounts', () => {
    expect(() => cleanAmounts([{ type: 'Lane hire', amount: 0 }])).toThrow('Type an amount');
    expect(cleanAmounts([{ type: 'Lane hire', amount: 25.555 }, { type: 'Shoe hire', amount: 0 }])).toEqual([{ type: 'Lane hire', amount: 25.56 }]);
  });
});

describe('holidays', () => {
  it('works out Easter and the national public holidays', () => {
    expect(easterSunday(2026).getDate()).toBe(5);
    expect(easterSunday(2027).getMonth()).toBe(2); // 28 March 2027
    const h2027 = publicHolidays(2027);
    expect(h2027.find((h) => h.name === 'Good Friday')?.start).toBe('2027-03-26');
    // 26 Jan 2025 is a Sunday: the holiday is the Monday after.
    expect(publicHolidays(2025).find((h) => h.name === 'Australia Day')?.start).toBe('2025-01-27');
  });

  it('lists what is coming up (Australia only)', () => {
    const soon = upcomingHolidays(new Date(2026, 11, 3), 30);
    expect(soon.map((h) => h.name)).toEqual(['Summer school holidays', 'Christmas Day', 'Boxing Day', 'New Year’s Day']);
    expect(soon[0].approximate).toBe(true);
    expect(upcomingHolidays(new Date(2026, 11, 3), 30, 'NZ')).toEqual([]);
  });
});

describe('links and the new system', () => {
  it('opens /leisure screens, and keeps shared screens inside /leisure', () => {
    expect(homeFor('owner', { systemType: 'leisure' })).toBe('/leisure/dashboard');
    expect(homeFor('employee', { systemType: 'leisure' })).toBe('/leisure/home');
    expect(systemPath('/transactions', 'leisure')).toBe('/leisure/transactions');
    expect(systemPath('/invoices/[id]', 'leisure')).toBe('/leisure/invoice/[id]');
    expect(systemPath('/ai-assistant', 'leisure')).toBe('/leisure/ai');
    expect(systemPath('/hospitality/sales', 'leisure')).toBe('/hospitality/sales');
    // Hospitality is unchanged.
    expect(systemPath('/transactions', 'hospitality')).toBe('/hospitality/transactions');
  });

  it('uses venue bank categories, and venue wording for money in', () => {
    expect(schemeForSystem('leisure').id).toBe('leisure');
    expect(schemeForSystem('hospitality').id).toBe('hospitality');
    const sortOut = (text: string) => LEISURE_RULES.find(([, re]) => re.test(text))?.[0];
    expect(sortOut('brunswick bowling service call')).toBe('Machine repairs & servicing');
    expect(sortOut('prize warehouse australia')).toBe('Arcade prizes');
    expect(sortOut('qbe insurance public liability')).toBe('Insurance & licences');
    expect(sortOut('silver chef equipment lease')).toBe('Equipment leases');
    expect(leisureCategoryLabel('Catering & functions')).toBe('Parties & functions');
    expect(leisureCategoryLabel('Rent')).toBe('Rent');
  });

  it('shows outgoings by type with their % of income (bank "Wages" counts as wages)', () => {
    const entry = (category: string, amount: number) => ({ id: category, date: new Date(), amount, title: '', subtitle: '', category, source: 'expense' as const });
    expect(outgoingsByCategory([entry('Wages & super', 300), entry('Wages', 100), entry('Rent', 200)], 1000)).toEqual([
      { category: 'Wages & super', amount: 400, share: 40 },
      { category: 'Rent', amount: 200, share: 20 },
    ]);
  });
});

describe('the booking system no longer offers Experiences & Venues', () => {
  it('is gone from the sign-up list, but saved businesses keep their type and wording', () => {
    expect(BOOKING_CATEGORIES.some((c) => c.id === 'experiences')).toBe(false);
    expect(BOOKING_TYPES.some((t) => t.categoryId === 'experiences')).toBe(false);
    const saved = ['experiences/escape-room-golf-simulator-karaoke-room'];
    expect(findBookingType(saved[0])?.services.length).toBeGreaterThan(0);
    expect(bookingWords(saved)).toEqual({ staff: 'host', booking: 'booking', customer: 'guest' });
  });
});

describe('AI Assistant and daily insights (leisure)', () => {
  const NOW = new Date('2026-12-03T02:00:00Z'); // Thursday 3 Dec, noon in Brisbane
  const d: LeisureData = {
    businessId: 'b',
    country: 'AU',
    gstRegistered: true,
    salesTypes: ['Lane hire', 'Shoe hire', 'Parties & groups'],
    sales: [
      { id: 's1', day: '2026-12-01', hour: 19, total: 500, source: 'sale', guests: 20, payment: 'card', lines: [{ type: 'Lane hire', amount: 400 }, { type: 'Shoe hire', amount: 100 }] },
      { id: 's2', day: '2026-12-02', hour: 14, total: 200, source: 'sale', guests: 10, payment: 'cash', lines: [{ type: 'Lane hire', amount: 200 }] },
    ],
    invoices: [{ day: '2026-12-01', total: 300 }],
    expenses: [{ id: 'e1', day: '2026-12-01', amount: 150, category: 'Power & gas', payee: 'Origin', description: '' }],
  };
  const s = {
    employees: [{ id: 'a', name: 'Sam', role: 'Lane attendant', employmentType: 'Casual', status: 'active', payRate: 40, payType: 'hourly' }],
    shifts: [{ id: 'sh1', date: '2026-12-02', start: '10:00', end: '20:00', employeeIds: ['a'], jobId: null, jobType: 'Lanes', location: '' }],
    payslips: [],
    contractorInvoices: [],
  } as unknown as BusinessSnapshot;
  const tool = (name: string, input: Record<string, unknown> = {}) => runLeisureTool(d, s, name, input, NOW).result as Record<string, any>;

  it('answers income, profit and wages questions from sales (not only invoices)', () => {
    const r = tool('leisure_money', { period: 'this_month' });
    expect(r).toMatchObject({ income: 1000, income_from_party_invoices: 300, outgoings: 150, profit: 850, profit_margin_percent: 85 });
  });

  it('knows the sales types, guests and busiest times', () => {
    expect(tool('leisure_sales_types', { period: 'this_month' }).best).toBe('Lane hire');
    expect(tool('leisure_guests', { period: 'this_month' })).toMatchObject({ guests: 30, spend_per_guest: 23.33, card: 500, cash: 200 });
    expect(tool('leisure_busiest_times', { period: 'this_month' }).busiest_hour).toBe('7 pm');
  });

  it('finds quiet days where wages were too high', () => {
    const r = tool('leisure_wages_vs_income', { period: 'this_week' });
    expect(r.days.find((x: { day: string }) => x.day === '2026-12-02')).toMatchObject({ income: 200, estimated_wages: 400, wages_percent: 200 });
    expect(r.high_wage_days).toEqual(['Wednesday 2 Dec 2026']);
  });

  it('only proposes changes (add a sales type or an expense)', () => {
    const added = runLeisureTool(d, s, 'leisure_propose_add_sales_type', { name: 'Glow bowling' }, NOW);
    expect(added.actions?.[0]).toMatchObject({ kind: 'add_sales_type', payload: { name: 'Glow bowling' } });
    expect(tool('leisure_propose_add_sales_type', { name: 'lane hire' }).error).toMatch(/already/);
    const expense = runLeisureTool(d, s, 'leisure_propose_add_expense', { amount: 95, payee: 'Prize Warehouse', category: 'arcade prizes' }, NOW);
    expect(expense.actions?.[0].payload).toMatchObject({ amount: 95, category: 'Arcade prizes' });
  });

  it('flags the quiet day and the holidays coming up', () => {
    const found = leisureInsights(d, s, NOW);
    expect(found.find((i) => i.check === 'leisure_quiet_day_wages')?.title).toBe('Quiet Wednesday: wages were 200% of income');
    // Holidays are flagged two weeks ahead: nothing yet on 3 Dec, summer school holidays by 10 Dec.
    expect(found.some((i) => i.check === 'leisure_holiday_coming')).toBe(false);
    const later = leisureInsights(d, s, new Date('2026-12-10T02:00:00Z'));
    expect(later.filter((i) => i.check === 'leisure_holiday_coming').map((i) => i.title)).toEqual(['Summer school holidays in 8 days']);
  });
});
