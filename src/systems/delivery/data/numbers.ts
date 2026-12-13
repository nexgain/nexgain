// Small number helpers for NexGain Delivery & Logistics (no app imports, so
// they're easy to test).

/** "$32.50" → 32.5; null if it isn't a number from 0 to max. */
export function parseAmount(text: string, max: number): number | null {
  const t = text.replace(/[$,\s]/g, '');
  const n = Number(t);
  return t !== '' && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

/** "85%" → 85; null unless 0–100. */
export function parsePercentText(text: string): number | null {
  return parseAmount(text.replace('%', ''), 100);
}

/** Rounds to cents. */
export const cents = (n: number) => Math.round(n * 100) / 100;

/** 1234.5 → "$1,234.50" (always 2 decimals). */
export function money(n: number) {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A phone-local Date -> "YYYY-MM-DD" (for date pickers). */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "YYYY-MM-DD" -> a phone-local Date at midday (for date pickers). */
export const fromDayKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
};

/** "2026-12-13" -> "Sun 13 Dec". */
export function shortDay(key: string) {
  const d = fromDayKey(key);
  return d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Text typed into a number box -> a number, or null when empty / not a number. */
export function numOrNull(text: string): number | null {
  const t = text.replace(/[$,\s%]/g, '');
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
