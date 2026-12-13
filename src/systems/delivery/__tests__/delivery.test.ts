import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

/* eslint-disable import/first */
import { homeFor, toSystemType, usesSharedScreens } from '@/data/systems';
import { systemPath } from '@/lib/nav';
import { fleetAlerts, fuelAlerts } from '@/systems/delivery/data/alerts';
import { parseCsv, parseDateKey, parseFuelCsv, parseLinktCsv, parseManifestCsv, parseMoney, parseTime } from '@/systems/delivery/data/csv';
import { parseAmount, parsePercentText } from '@/systems/delivery/data/numbers';
import { agreementLines, currentAgreement, payShort, perDrop, subbieWeek, waitingAgreement } from '@/systems/delivery/data/pay-logic';
import { bestOrder, distanceKm, routeKm, sortStops } from '@/systems/delivery/data/route-logic';
import { sampleDelivery } from '@/systems/delivery/data/sample';
import { breakMinutes, currentBreak, hoursText, isMissedClockOut, weekStartKey, workedMinutes } from '@/systems/delivery/data/shift-logic';
import { dayStats, remainingStops } from '@/systems/delivery/data/stats';
import type { PayAgreement } from '@/systems/delivery/data/types';

describe('Delivery & Logistics is system 7', () => {
  it('is its own system with its own home pages and shared screens under /delivery', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(toSystemType('delivery')).toBe('delivery');
    expect(homeFor('owner', { systemType: 'delivery' })).toBe('/delivery/dashboard');
    expect(homeFor('employee', { systemType: 'delivery' })).toBe('/delivery/home');
    expect(usesSharedScreens('delivery')).toBe(true);
    expect(systemPath('/payroll', 'delivery')).toBe('/delivery/payroll');
    expect(systemPath('/contractors/abc', 'delivery')).toBe('/delivery/contractors/abc');
    // No jobs or customer invoices: the home page instead.
    expect(systemPath('/jobs', 'delivery')).toBe('/delivery/dashboard');
    expect(systemPath('/delivery/fuel', 'delivery')).toBe('/delivery/fuel');
    warn.mockRestore();
  });
});

describe('clock in / out', () => {
  const shift = {
    startedAt: '2026-12-13T20:00:00Z',
    endedAt: '2026-12-14T05:00:00Z',
    breaks: [{ start: '2026-12-14T00:00:00Z', end: '2026-12-14T00:30:00Z' }],
  };
  it('takes breaks off the hours worked', () => {
    expect(breakMinutes(shift)).toBe(30);
    expect(workedMinutes(shift)).toBe(8 * 60 + 30);
    expect(hoursText(510)).toBe('8h 30m');
  });
  it('counts a break still going up to now, and knows they are on a break', () => {
    const open = { startedAt: '2026-12-13T20:00:00Z', endedAt: null, breaks: [{ start: '2026-12-13T22:00:00Z', end: null }] };
    const now = new Date('2026-12-13T22:15:00Z');
    expect(workedMinutes(open, now)).toBe(120);
    expect(currentBreak(open)).not.toBeNull();
  });
  it('flags a missed clock-out after the limit', () => {
    expect(isMissedClockOut({ startedAt: '2026-12-13T00:00:00Z', endedAt: null }, 12, new Date('2026-12-13T13:00:00Z'))).toBe(true);
    expect(isMissedClockOut({ startedAt: '2026-12-13T00:00:00Z', endedAt: null }, 12, new Date('2026-12-13T11:00:00Z'))).toBe(false);
  });
  it('finds the Monday', () => {
    expect(weekStartKey('2026-12-13')).toBe('2026-12-07');
    expect(weekStartKey('2026-12-14')).toBe('2026-12-14');
  });
});

describe('pay agreements', () => {
  it('works out a subcontractor’s week: drops × rate × cut, minus tolls and fines', () => {
    expect(perDrop(2.8, 85)).toBe(2.38);
    expect(subbieWeek({ drops: 200, ratePerDrop: 2.8, cutPercent: 85, less: 12.5 })).toEqual({ each: 2.38, earned: 476, total: 463.5 });
  });
  it('explains it in plain English', () => {
    const lines = agreementLines({ kind: 'subcontractor', hourlyRate: null, ratePerDrop: 2.5, cutPercent: 80, fuelPaidBy: 'driver', tollsPaidBy: 'driver', finesPaidBy: 'driver', notes: '' }, 100);
    expect(lines[0]).toBe('80% of $2.50 per drop = $2.00 for each parcel delivered.');
    expect(lines[1]).toContain('$200.00');
    expect(lines.join(' ')).toContain('taken off their weekly invoice');
    expect(agreementLines({ kind: 'employee', hourlyRate: 32, ratePerDrop: null, cutPercent: null, fuelPaidBy: 'business', tollsPaidBy: 'business', finesPaidBy: 'driver', notes: '' })[0]).toContain('$32.00 an hour');
  });
  it('uses the newest accepted agreement, and shows one still waiting', () => {
    const a = (id: string, status: PayAgreement['status'], createdAt: string, hourlyRate = 30): PayAgreement => ({ id, employeeId: 'e', kind: 'employee', hourlyRate, ratePerDrop: null, cutPercent: null, fuelPaidBy: 'business', tollsPaidBy: 'business', finesPaidBy: 'driver', notes: '', status, declineReason: '', respondedAt: null, createdAt });
    const list = [a('1', 'replaced', '2026-01-01'), a('2', 'accepted', '2026-02-01', 32), a('3', 'sent', '2026-03-01', 34)];
    expect(currentAgreement(list, 'e')?.id).toBe('2');
    expect(waitingAgreement(list, 'e')?.id).toBe('3');
    expect(payShort(currentAgreement(list, 'e'))).toBe('$32.00/hr');
  });
  it('reads typed numbers', () => {
    expect(parseAmount('$32.50', 500)).toBe(32.5);
    expect(parseAmount('', 500)).toBeNull();
    expect(parsePercentText('85%')).toBe(85);
    expect(parsePercentText('120')).toBeNull();
  });
});

describe('CSV imports', () => {
  it('splits CSV with quotes and Windows line endings', () => {
    expect(parseCsv('a,"b, c",d\r\n"e ""x""",f,\r\n')).toEqual([
      ['a', 'b, c', 'd'],
      ['e "x"', 'f', ''],
    ]);
  });
  it('reads Australian dates, times and money', () => {
    expect(parseDateKey('13/12/2026')).toBe('2026-12-13');
    expect(parseDateKey('2026-12-13')).toBe('2026-12-13');
    expect(parseDateKey('13-12-26')).toBe('2026-12-13');
    expect(parseTime('7:05 PM')).toBe('19:05');
    expect(parseTime('07:42:10')).toBe('07:42');
    expect(parseMoney('(4.50)')).toBe(-4.5);
    expect(parseMoney('$1,234.50')).toBe(1234.5);
  });
  it('imports a manifest (skipping repeats and blank barcodes)', () => {
    const csv = 'Tracking Number,Receiver Name,Mobile,Address Line 1,Suburb,Postcode\nab1,Sam Lee,0400111222,12 Smith St,Carindale,4152\nAB1,Dup,,,,\n,No code,,,,\nAB2,Jo,,3 High St,Camp Hill,4152';
    const r = parseManifestCsv(csv);
    expect(r.error).toBeNull();
    expect(r.rows.map((x) => x.barcode)).toEqual(['AB1', 'AB2']);
    expect(r.rows[0]).toMatchObject({ recipientName: 'Sam Lee', address: '12 Smith St', suburb: 'Carindale', postcode: '4152' });
    expect(r.skipped).toBe(2);
    expect(parseManifestCsv('name,address\nSam,1 St').error).toMatch(/barcode/);
  });
  it('imports a Linkt statement (credits left out, every trip has a reference)', () => {
    const csv = 'Trip Date,Trip Time,Tag/LPN,Toll Point Description,Amount ($)\n12/12/2026,7:42 AM,0012345,Gateway Motorway,4.62\n12/12/2026,8:00,0012345,Payment,-50.00';
    const r = parseLinktCsv(csv);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ day: '2026-12-12', time: '07:42', tagOrPlate: '0012345', road: 'Gateway Motorway', amount: 4.62 });
    expect(r.rows[0].reference).toMatch(/^linkt:/);
    expect(r.skipped).toBe(1);
  });
  it('imports a fuel card statement and keeps only the last 4 digits', () => {
    const r = parseFuelCsv('Transaction Date,Card Number,Site Name,Product,Quantity,Total Amount\n11/12/2026 06:50,7034 **** **** 4821,Shell Eagle Farm,Diesel,61.2,118.40');
    expect(r.rows[0]).toMatchObject({ day: '2026-12-11', time: '06:50', last4: '4821', station: 'Shell Eagle Farm', litres: 61.2, amount: 118.4 });
  });
});

describe('routes', () => {
  const p = (id: string, address: string, suburb: string, postcode: string, lat: number | null = null, lng: number | null = null) => ({ id, address, suburb, postcode, lat, lng });
  it('groups by postcode, suburb and street without map positions (same address = one stop)', () => {
    const out = sortStops([p('a', '20 Smith St', 'Carindale', '4152'), p('b', '5 Logan Rd', 'Mount Gravatt', '4122'), p('c', '3 Smith St', 'Carindale', '4152'), p('d', '20 Smith St', 'Carindale', '4152')], null);
    // One side of Smith St (even numbers) then the other (odd).
    expect(out.map((x) => x.id)).toEqual(['b', 'a', 'd', 'c']);
    expect(out.find((x) => x.id === 'a')?.stopOrder).toBe(out.find((x) => x.id === 'd')?.stopOrder);
  });
  it('goes to the nearest next stop from the depot when it has map positions', () => {
    const depot = { lat: -27.4, lng: 153.0 };
    const out = sortStops([p('far', 'x', '', '', -27.6, 153.0), p('near', 'y', '', '', -27.41, 153.0), p('mid', 'z', '', '', -27.5, 153.0)], depot);
    expect(out.map((x) => x.id)).toEqual(['near', 'mid', 'far']);
    expect(Math.round(distanceKm({ lat: -27.4, lng: 153 }, { lat: -27.5, lng: 153 }))).toBe(11);
  });
});

describe('route planning', () => {
  it('never doubles back: the planned route is no longer than nearest-next, and fixes crossings', () => {
    // Stops along two streets: nearest-next zig-zags across, the planner shouldn't.
    const pts = [
      { lat: -27.5, lng: 153.0 },
      { lat: -27.5, lng: 153.03 },
      { lat: -27.52, lng: 153.01 },
      { lat: -27.5, lng: 153.01 },
      { lat: -27.52, lng: 153.03 },
      { lat: -27.52, lng: 153.0 },
      { lat: -27.5, lng: 153.02 },
      { lat: -27.52, lng: 153.02 },
    ];
    const start = { lat: -27.49, lng: 152.99 };
    const order = bestOrder(pts, start);
    expect([...order].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const km = routeKm(order.map((i) => pts[i]), start)!;
    // The shortest way: along one street and back along the other (1.5 km to the first stop + 3 + 2.2 + 3 ≈ 9.6 km).
    // Zig-zagging between the streets would be over 13 km.
    expect(km).toBeLessThan(9.7);
  });
  it('slots stops it can’t find on the map in next to the same postcode', () => {
    const out = sortStops(
      [
        { id: 'a', address: '1 A St', suburb: 'X', postcode: '4000', lat: -27.4, lng: 153.0 },
        { id: 'b', address: '9 B St', suburb: 'Y', postcode: '4100', lat: -27.6, lng: 153.0 },
        { id: 'c', address: '2 C St', suburb: 'X', postcode: '4000', lat: null, lng: null },
      ],
      { lat: -27.39, lng: 153.0 },
    );
    expect(out.map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('Home numbers and alerts (sample data)', () => {
  const today = '2026-12-13';
  const d = sampleDelivery(today, new Date('2026-12-13T02:00:00Z'));
  it('counts today’s parcels and works out revenue, costs and profit', () => {
    const s = dayStats(d, today, new Date('2026-12-13T02:00:00Z'));
    expect(s.total).toBe(72);
    expect(s.delivered).toBe(40);
    expect(s.failed).toBe(3);
    expect(s.revenue).toBeGreaterThan(0);
    expect(s.profit).toBe(Math.round((s.revenue - s.costs) * 100) / 100);
    expect(s.vansOut).toBe(3);
  });
  it('groups a driver’s remaining parcels into stops', () => {
    const left = remainingStops(d.parcels.filter((x) => x.employeeId === d.drivers[0].employeeId && x.dueOn === today));
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((g) => g.every((x) => x.address === g[0].address))).toBe(true);
  });
  it('warns about rego, service and licences coming up', () => {
    const titles = fleetAlerts(d, today).map((a) => a.title);
    expect(titles).toContain('Van 1: rego due in 12 days');
    expect(titles).toContain('Van 2: service due in 5 days');
    expect(titles).toContain("Priya Singh's licence expires in 21 days");
  });
  it('flags fuel bought off shift', () => {
    expect(fuelAlerts(d).some((a) => a.title === 'Fuel bought off shift')).toBe(true);
  });
});
