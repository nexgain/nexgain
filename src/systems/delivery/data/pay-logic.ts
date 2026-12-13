// Pay agreements: the live summary the owner sees while editing, and what a
// subcontractor's week comes to. No app imports (tested on its own).
import { cents, money } from './numbers';
import type { DriverKind, PaidBy, PayAgreement } from './types';

export type AgreementDraft = {
  kind: DriverKind;
  hourlyRate: number | null;
  ratePerDrop: number | null;
  cutPercent: number | null;
  fuelPaidBy: PaidBy;
  tollsPaidBy: PaidBy;
  finesPaidBy: PaidBy;
  notes: string;
};

/** What a subcontractor earns per drop. */
export const perDrop = (ratePerDrop: number, cutPercent: number) => cents((ratePerDrop * cutPercent) / 100);

/** A subcontractor's week: drops x rate x cut, minus what they owe (tolls, fines, fuel), plus what's paid back. */
export function subbieWeek(input: { drops: number; ratePerDrop: number; cutPercent: number; less?: number; plus?: number }) {
  const each = perDrop(input.ratePerDrop, input.cutPercent);
  const earned = cents(input.drops * each);
  const total = cents(earned - (input.less ?? 0) + (input.plus ?? 0));
  return { each, earned, total };
}

const who = (p: PaidBy) => (p === 'business' ? 'the business' : 'the driver');

/** Plain-English lines for the live summary (and the driver's "Accept your pay agreement" screen). */
export function agreementLines(a: AgreementDraft, exampleDrops = 150): string[] {
  const lines: string[] = [];
  if (a.kind === 'employee') {
    const rate = a.hourlyRate ?? 0;
    lines.push(`${money(rate)} an hour, paid through payroll with super and tax.`);
    lines.push(`A 38-hour week is about ${money(cents(rate * 38))} before tax.`);
  } else {
    const rate = a.ratePerDrop ?? 0;
    const cut = a.cutPercent ?? 0;
    const each = perDrop(rate, cut);
    lines.push(`${cut}% of ${money(rate)} per drop = ${money(each)} for each parcel delivered.`);
    lines.push(`${exampleDrops} drops in a week = ${money(cents(each * exampleDrops))}, invoiced weekly (ABN, no super).`);
  }
  lines.push(`Fuel is paid by ${who(a.fuelPaidBy)}. Tolls are paid by ${who(a.tollsPaidBy)}. Fines are paid by ${who(a.finesPaidBy)}.`);
  if (a.kind === 'subcontractor' && (a.tollsPaidBy === 'driver' || a.finesPaidBy === 'driver')) {
    lines.push('Anything the driver pays is taken off their weekly invoice.');
  }
  return lines;
}

/** The agreement in force for a driver (the newest accepted one). */
export function currentAgreement(list: PayAgreement[], employeeId: string): PayAgreement | null {
  return list.filter((a) => a.employeeId === employeeId && a.status === 'accepted').sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] ?? null;
}

/** One waiting for the driver to answer. */
export function waitingAgreement(list: PayAgreement[], employeeId: string): PayAgreement | null {
  return list.filter((a) => a.employeeId === employeeId && a.status === 'sent').sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] ?? null;
}

/** The newest agreement of any status (for the owner's Drivers list). */
export function latestAgreement(list: PayAgreement[], employeeId: string): PayAgreement | null {
  return list.filter((a) => a.employeeId === employeeId && a.status !== 'replaced').sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] ?? null;
}

/** Short line for a driver card, e.g. "$32.00/hr" or "85% of $2.50/drop". */
export function payShort(a: Pick<PayAgreement, 'kind' | 'hourlyRate' | 'ratePerDrop' | 'cutPercent'> | null): string {
  if (!a) return 'No pay agreement yet';
  return a.kind === 'employee' ? `${money(a.hourlyRate ?? 0)}/hr` : `${a.cutPercent ?? 0}% of ${money(a.ratePerDrop ?? 0)}/drop`;
}
