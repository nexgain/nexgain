// NexGain Hospitality: who can be rostered (availability + dates off). FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import type { WeeklyAvailability } from '@/data/availability';
import { availableStaff, staffChoice } from '@/systems/hospitality/data/roster';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const off = { available: false, start: '08:00', end: '17:00' };
/** Available Monday 9am–5pm only. */
const mondays: WeeklyAvailability = [{ available: true, start: '09:00', end: '17:00' }, off, off, off, off, off, off];
const availability = { sam: mondays, jo: mondays };
const MONDAY = new Date(2030, 6, 15); // Mon 15 Jul 2030
const TUESDAY = new Date(2030, 6, 16);
const daysOff = [{ id: 'd1', employeeId: 'jo', date: '2030-07-15', note: '' }];

describe('who can be rostered', () => {
  it('only staff available that day, at those times, without that date off', () => {
    expect(availableStaff(['sam', 'jo', 'new'], MONDAY, undefined, availability, daysOff)).toEqual(['sam']);
    expect(availableStaff(['sam'], MONDAY, { start: '10:00', end: '14:00' }, availability, [])).toEqual(['sam']);
    // Outside their hours, or a day they don't work: not offered.
    expect(availableStaff(['sam'], MONDAY, { start: '06:00', end: '14:00' }, availability, [])).toEqual([]);
    expect(availableStaff(['sam'], TUESDAY, undefined, availability, [])).toEqual([]);
  });

  it('says why someone isn’t offered', () => {
    expect(staffChoice('jo', MONDAY, undefined, availability, daysOff)).toBe('day-off');
    expect(staffChoice('sam', TUESDAY, undefined, availability, daysOff)).toBe('unavailable');
    expect(staffChoice('new', MONDAY, undefined, availability, daysOff)).toBe('not-set');
    expect(staffChoice('sam', MONDAY, undefined, availability, daysOff)).toBe('available');
  });
});
