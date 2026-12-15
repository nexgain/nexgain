// Clock in / out maths for drivers: time worked (minus breaks), whether
// they're on a break, and missed clock-outs. No app imports, so it's tested
// on its own (src/systems/delivery/__tests__).
import type { Shift } from './types';

const MIN = 60_000;
const ms = (iso: string) => new Date(iso).getTime();

/** Minutes spent on breaks (a break still going counts up to now). */
export function breakMinutes(shift: Pick<Shift, 'breaks' | 'endedAt'>, now = new Date()): number {
  const end = shift.endedAt ? ms(shift.endedAt) : now.getTime();
  let total = 0;
  for (const b of shift.breaks) {
    const s = ms(b.start);
    const e = b.end ? ms(b.end) : end;
    if (Number.isFinite(s) && e > s) total += Math.min(e, end) - s;
  }
  return Math.max(0, Math.round(total / MIN));
}

/** Minutes worked: start to finish (or now), minus breaks. */
export function workedMinutes(shift: Pick<Shift, 'startedAt' | 'endedAt' | 'breaks'>, now = new Date()): number {
  const end = shift.endedAt ? ms(shift.endedAt) : now.getTime();
  const total = Math.max(0, Math.round((end - ms(shift.startedAt)) / MIN));
  return Math.max(0, total - breakMinutes(shift, now));
}

/** The break going on right now, if any. */
export function currentBreak(shift: Pick<Shift, 'breaks' | 'endedAt'>) {
  if (shift.endedAt) return null;
  return shift.breaks.find((b) => !b.end) ?? null;
}

/** Still clocked in after more than `maxHours`: they probably forgot to clock out. */
export function isMissedClockOut(shift: Pick<Shift, 'startedAt' | 'endedAt'>, maxHours: number, now = new Date()): boolean {
  return !shift.endedAt && now.getTime() - ms(shift.startedAt) > maxHours * 60 * MIN;
}

/** 275 → "4h 35m"; 40 → "40m". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** "HH:MM:SS" running timer. */
export function timerText(minutesOrSeconds: { seconds: number }): string {
  const s = Math.max(0, Math.floor(minutesOrSeconds.seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** The Monday of the week a "YYYY-MM-DD" date falls in. */
export function weekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const back = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}
