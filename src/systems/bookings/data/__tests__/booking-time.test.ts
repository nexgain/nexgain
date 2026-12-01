// NexGain Bookings: times in the business's own time zone, link names, who does
// which service and prices in the business's currency. FAKE values only.
import { describe, expect, it, jest } from '@jest/globals';

import {
  addDays,
  format12h,
  formatDayKey,
  formatDuration,
  todayIn,
  weekdayOf,
  zonedParts,
  zonedToIso,
} from '@/systems/bookings/data/booking-time';
import { parsePriceText } from '@/systems/bookings/components/owner/staff-prices-card';
import {
  bookingLink,
  cancellationFeeFor,
  doesService,
  type BookingService,
  cleanSlug,
  currencyCode,
  depositFor,
  depositRuleFor,
  parseDepositText,
  remainingAfterDeposit,
  formatPrice,
  priceFor,
  priceKey,
  staffForService,
  type BookingStaff,
} from '@/systems/bookings/data/bookings';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('business time zones', () => {
  it('turns a local time into the exact moment, with daylight saving', () => {
    expect(zonedToIso('2027-01-04', '09:00', 'Australia/Sydney')).toBe('2027-01-03T22:00:00.000Z'); // summer, UTC+11
    expect(zonedToIso('2027-07-05', '09:00', 'Australia/Sydney')).toBe('2027-07-04T23:00:00.000Z'); // winter, UTC+10
    expect(zonedToIso('2027-01-04', '09:00', 'Australia/Brisbane')).toBe('2027-01-03T23:00:00.000Z'); // no daylight saving
    expect(zonedToIso('2026-11-23', '09:00', 'America/New_York')).toBe('2026-11-23T14:00:00.000Z');
    expect(zonedToIso('2027-07-05', '09:00', 'Europe/London')).toBe('2027-07-05T08:00:00.000Z'); // British Summer Time
  });

  it('shows an exact moment as the business’s local date and time', () => {
    expect(zonedParts('2027-01-03T22:00:00.000Z', 'Australia/Sydney')).toMatchObject({ date: '2027-01-04', time: '09:00', weekday: 0 });
    expect(zonedParts('2026-11-23T14:30:00.000Z', 'America/New_York')).toMatchObject({ date: '2026-11-23', time: '09:30' });
    // Same moment, different day in London.
    expect(zonedParts('2027-01-03T22:00:00.000Z', 'Europe/London').date).toBe('2027-01-03');
  });

  it('works out today in the business’s time zone', () => {
    const lateUtc = new Date('2026-11-16T20:00:00.000Z');
    expect(todayIn('Australia/Sydney', lateUtc)).toBe('2026-11-17');
    expect(todayIn('Europe/London', lateUtc)).toBe('2026-11-16');
  });

  it('formats days, times and lengths', () => {
    expect(weekdayOf('2026-11-16')).toBe(0); // Monday
    expect(weekdayOf('2026-11-22')).toBe(6); // Sunday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(formatDayKey('2026-11-17')).toBe('Tue 17 Nov');
    expect(format12h('00:15')).toBe('12:15 am');
    expect(format12h('13:05')).toBe('1:05 pm');
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(90)).toBe('1 hr 30 min');
  });
});

describe('booking links', () => {
  it('makes a clean link name from what the owner types', () => {
    expect(cleanSlug("Jo's Cuts & Colour!")).toBe('jos-cuts-colour');
    expect(cleanSlug('  --Fade  Lab-- ')).toBe('fade-lab');
    expect(cleanSlug('!!!')).toBe('');
    expect(bookingLink('fade-lab')).toBe('https://nexgain.github.io/nexgain/book/?b=fade-lab');
  });
});

describe('who does which service, at what price', () => {
  const staff = [
    { id: 'john', name: 'John Fake', isOwner: false, active: true } as BookingStaff,
    { id: 'sarah', name: 'Sarah Fake', isOwner: false, active: true } as BookingStaff,
    { id: 'owner', name: 'Owner Fake', isOwner: true, active: false } as BookingStaff,
  ];
  const fade = { id: 'fade', price: 45 } as BookingService;
  // John $50, Sarah blank (the usual $45); the owner doesn't do the work.
  const prices = new Map<string, number | null>([
    [priceKey('john', 'fade'), 50],
    [priceKey('sarah', 'fade'), null],
    [priceKey('owner', 'fade'), null],
  ]);

  it('only people who ticked the service, and can be booked', () => {
    expect(doesService('john', 'fade', prices)).toBe(true);
    expect(doesService('john', 'beard', prices)).toBe(false);
    expect(staffForService(fade, staff, prices).map((s) => s.id)).toEqual(['john', 'sarah']);
    expect(staffForService({ ...fade, id: 'beard' }, staff, prices)).toEqual([]);
  });

  it('their own price, or the usual one when blank', () => {
    expect(priceFor(fade, 'john', prices)).toBe(50);
    expect(priceFor(fade, 'sarah', prices)).toBe(45);
    expect(priceFor(fade, null, prices)).toBe(45);
  });
});

describe('prices in the business’s currency', () => {
  it('uses AUD, GBP or USD', () => {
    expect(currencyCode('AUD – Australian Dollar')).toBe('AUD');
    expect(currencyCode('GBP – British Pound')).toBe('GBP');
    expect(currencyCode(undefined)).toBe('AUD');
    expect(formatPrice(40, { currency: 'AUD' })).toBe('$40.00');
    expect(formatPrice(40, { currency: 'GBP' })).toBe('£40.00');
    expect(formatPrice(1234.5, { currency: 'USD', whole: true })).toBe('$1,235');
  });
});

describe('staff prices', () => {
  const haircut = { id: 'cut', price: 40 };
  const prices = new Map([[priceKey('alex', 'cut'), 55]]);
  it('uses the person’s own price, else the usual price', () => {
    expect(priceFor(haircut, 'alex', prices)).toBe(55);
    expect(priceFor(haircut, 'sam', prices)).toBe(40);
    expect(priceFor(haircut, null, prices)).toBe(40);
    expect(priceFor({ id: 'beard', price: null }, 'alex', prices)).toBeNull();
  });
  it('reads prices the owner types', () => {
    expect(parsePriceText('55')).toBe(55);
    expect(parsePriceText(' $55.50 ')).toBe(55.5);
    expect(parsePriceText('')).toBeNull();
    expect(parsePriceText('fifty')).toBeUndefined();
    expect(parsePriceText('55.555')).toBeUndefined();
  });
});

describe('deposits and cancellation fees', () => {
  const off = { depositType: 'none' as const, depositValue: 0 };
  it('works out the deposit like the database does', () => {
    expect(depositFor(40, off)).toBe(0);
    expect(depositFor(40, { depositType: 'fixed', depositValue: 15 })).toBe(15);
    expect(depositFor(10, { depositType: 'fixed', depositValue: 15 })).toBe(15); // no cap: can be more than the price
    expect(depositFor(40, { depositType: 'fixed', depositValue: 12.5 })).toBe(12.5);
    expect(depositFor(60, { depositType: 'percent', depositValue: 25 })).toBe(15);
    expect(depositFor(45, { depositType: 'percent', depositValue: 12.5 })).toBe(5.63);
    expect(depositFor(19.99, { depositType: 'percent', depositValue: 15 })).toBe(3); // 2.9985 -> 3.00
    expect(depositFor(40, { depositType: 'percent', depositValue: 100 })).toBe(40);
  });
  it('uses the staff member’s own deposit, or the business’s', () => {
    const business = { depositType: 'fixed' as const, depositValue: 10 };
    expect(depositRuleFor({ depositType: 'default', depositValue: 0 }, business)).toEqual(business);
    expect(depositRuleFor({ depositType: 'percent', depositValue: 50 }, business)).toEqual({ depositType: 'percent', depositValue: 50 });
    expect(depositRuleFor({ depositType: 'fixed', depositValue: 30 }, off)).toEqual({ depositType: 'fixed', depositValue: 30 });
    expect(depositRuleFor(null, business)).toEqual(business);
  });
  it('shows what’s left on the day, never below 0', () => {
    expect(remainingAfterDeposit(40, 10)).toBe(30);
    expect(remainingAfterDeposit(40, 55)).toBe(0);
    expect(remainingAfterDeposit(null, 10)).toBe(0);
  });
  it('checks typed deposits with friendly messages', () => {
    expect(parseDepositText('12.50', 'fixed')).toEqual({ value: 12.5 });
    expect(parseDepositText('$1000', 'fixed')).toEqual({ value: 1000 });
    expect(parseDepositText('12.5%', 'percent')).toEqual({ value: 12.5 });
    expect(parseDepositText('100', 'percent')).toEqual({ value: 100 });
    expect('error' in parseDepositText('', 'fixed')).toBe(true);
    expect('error' in parseDepositText('0', 'fixed')).toBe(true);
    expect('error' in parseDepositText('-5', 'fixed')).toBe(true);
    expect('error' in parseDepositText('ten', 'fixed')).toBe(true);
    expect('error' in parseDepositText('101', 'percent')).toBe(true);
  });
  it('works out the cancellation fee', () => {
    const fee = { cancellationFeeEnabled: true, cancellationFeeType: 'fixed' as const, cancellationFeeValue: 20 };
    expect(cancellationFeeFor(60, fee)).toBe(20);
    expect(cancellationFeeFor(60, { ...fee, cancellationFeeType: 'percent', cancellationFeeValue: 50 })).toBe(30);
    expect(cancellationFeeFor(60, { ...fee, cancellationFeeEnabled: false })).toBe(0);
  });
});
