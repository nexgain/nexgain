// NexGain Hospitality (cafes and restaurants): the Roster.
//
// Reuses the service-based system's shifts (src/data/shifts.ts, the "shifts"
// table) and weekly availability (src/data/availability.ts). Hospitality shifts
// are kept simple: date, start, end, the employee and notes (no job type,
// location or tasks).
// New: dates an employee can't work (employee_unavailable_dates, see
// supabase/migrations/20261206000000_hospitality_roster.sql). When the owner
// adds a shift, only staff who are available that day (and at those times,
// if they set times), and haven't marked that date off, are offered.
import { availabilityFor, availabilityOn, type WeeklyAvailability } from '@/data/availability';
import { businessStore } from '@/data/business';
import { createStore } from '@/data/store';
import { toDateKey } from '@/data/shifts';
import { supabase } from '@/lib/supabase';

export type UnavailableDate = { id: string; employeeId: string; date: string; note: string };

export const unavailableDatesStore = createStore<UnavailableDate[]>([]);
export const useUnavailableDates = () => unavailableDatesStore.use();

type Row = { id: string; employee_id: string; date: string; note: string };
const fromRow = (r: Row): UnavailableDate => ({ id: r.id, employeeId: r.employee_id, date: r.date, note: r.note });

/** The dates this person can see: every employee's for the owner, their own for an employee. */
export async function loadUnavailableDates() {
  const { data, error } = await supabase.from('employee_unavailable_dates').select('id, employee_id, date, note').order('date');
  // Before the database update is run there are none.
  if (error) return;
  unavailableDatesStore.set((data as Row[]).map(fromRow));
}

/** The employee marks a date they can't work. Returns an error message, or null. */
export async function addUnavailableDate(employeeId: string, date: string, note = ''): Promise<string | null> {
  if (unavailableDatesStore.get().some((d) => d.employeeId === employeeId && d.date === date)) return null;
  let businessId = businessStore.get()?.id ?? null;
  if (!businessId) {
    const { data } = await supabase.from('employees').select('business_id').eq('id', employeeId).single<{ business_id: string }>();
    businessId = data?.business_id ?? null;
  }
  if (!businessId) return 'Couldn’t save the date. Please try again.';
  const { data, error } = await supabase
    .from('employee_unavailable_dates')
    .insert({ business_id: businessId, employee_id: employeeId, date, note: note.trim().slice(0, 200) })
    .select('id, employee_id, date, note')
    .single<Row>();
  if (error) {
    if (/does not exist|schema cache/i.test(error.message)) return 'This isn’t switched on yet. Please ask your manager.';
    return 'Couldn’t save the date. Check your internet connection and try again.';
  }
  unavailableDatesStore.set((all) => [...all, fromRow(data)].sort((a, b) => a.date.localeCompare(b.date)));
  return null;
}

export async function removeUnavailableDate(id: string): Promise<string | null> {
  const { error } = await supabase.from('employee_unavailable_dates').delete().eq('id', id);
  if (error) return 'Couldn’t remove the date. Please try again.';
  unavailableDatesStore.set((all) => all.filter((d) => d.id !== id));
  return null;
}

// ---------------------------------------------------------------------------
// Who can work (pure, tested)
// ---------------------------------------------------------------------------

export type StaffChoice = 'available' | 'not-set' | 'day-off' | 'unavailable';

/**
 * Whether an employee can be rostered on `date` (from start to end):
 * - "available": their weekly availability covers it and the date isn't marked off
 * - "day-off": they marked this date as one they can't work
 * - "unavailable": not a day they work, or outside their hours
 * - "not-set": they haven't set their availability yet
 */
export function staffChoice(
  employeeId: string,
  date: Date,
  times: { start: string; end: string } | undefined,
  availability: Record<string, WeeklyAvailability>,
  daysOff: UnavailableDate[],
): StaffChoice {
  const key = toDateKey(date);
  if (daysOff.some((d) => d.employeeId === employeeId && d.date === key)) return 'day-off';
  const status = availabilityOn(availabilityFor(availability, employeeId), date, times);
  return status === 'available' ? 'available' : status === 'not-set' ? 'not-set' : 'unavailable';
}

/** The ids of the staff who can be rostered then (only these are offered when adding a shift). */
export function availableStaff(
  employeeIds: string[],
  date: Date,
  times: { start: string; end: string } | undefined,
  availability: Record<string, WeeklyAvailability>,
  daysOff: UnavailableDate[],
) {
  return employeeIds.filter((id) => staffChoice(id, date, times, availability, daysOff) === 'available');
}
