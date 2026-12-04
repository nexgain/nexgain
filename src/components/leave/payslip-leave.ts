// Payslips (screen and PDF, all five systems): the extra pay lines (Saturday,
// Sunday, public holiday, annual leave, sick leave...) and the leave balances
// after the pay run, from what the payslip saved. Payslips without any (older
// ones, or before Leave & Pay Rates were switched on) show exactly as before.
import { hoursText, type ExtraLine } from '@/data/leave/rules';
import { payslipExtrasStore, type StoredExtras } from '@/data/leave/store';

export type PayslipExtraRow = { label: string; hours: string; rate: string; amount: number };

/** The rows to add under the usual earnings, e.g. "Public holiday · 8 hrs · 250% · $600.00". */
export function extraRows(extras: StoredExtras | null): PayslipExtraRow[] {
  return (extras?.lines ?? []).map((l: ExtraLine) => ({
    label: l.label,
    hours: hoursText(l.hours).replace(' hrs', ''),
    rate: l.percent === null ? '—' : `${l.percent}%`,
    amount: l.amount,
  }));
}

/** Ordinary hours on the payslip, without the hours paid in a weekend / public holiday line. */
export function ordinaryHoursShown(ordinaryHours: number, extras: StoredExtras | null) {
  return Math.round((ordinaryHours - (extras?.movedOrdinary ?? 0)) * 100) / 100;
}

/** Overtime hours on the payslip, without the hours paid at a (higher) weekend / public holiday rate. */
export function overtimeHoursShown(overtimeHours: number, extras: StoredExtras | null) {
  return Math.round((overtimeHours - (extras?.movedOvertime ?? 0)) * 100) / 100;
}

/** The balances after this pay run (null = none saved). */
export function balancesOf(extras: StoredExtras | null) {
  if (!extras || (extras.annualBalance === null && extras.sickBalance === null)) return null;
  return { annual: extras.annualBalance ?? 0, sick: extras.sickBalance ?? 0 };
}

/** For the PDF: what the payslip saved (read from the store, no hook). */
export const savedExtras = (payslipId: string) => payslipExtrasStore.get()[payslipId] ?? null;
