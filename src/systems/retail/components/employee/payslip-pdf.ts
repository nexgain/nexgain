// One payslip as a single portrait A4 PDF, laid out like the on-screen payslip.
import { balancesOf, extraRows, ordinaryHoursShown, overtimeHoursShown, savedExtras } from '@/components/leave/payslip-leave';
import { daysText, hoursText } from '@/data/leave/rules';
import { superRateOf, type BusinessProfile } from '@/data/business';
import { formatShortDate } from '@/data/employee-roster';
import { formatCurrency as money, formatHrs, type PayslipView } from '@/data/employee-payslips';
import { TAX_ESTIMATE_NOTE } from '@/data/tax';
import { escapeHtml as esc, sharePdf } from '@/lib/share-pdf';
import { businessUsesSuper } from '@/data/super-rules';
import { isUkBusiness, UK_TAX_NOTE } from '@/data/uk/wording';

export type PayslipPerson = { name: string; position: string; employeeId: string };

const rateText = (v: PayslipView, rate: number) => (v.salaried ? `${money(rate)}/yr` : `${money(rate)}/hr`);

export function buildPayslipHtml(v: PayslipView, business: BusinessProfile | null, person: PayslipPerson) {
  // Weekend / public holiday / leave lines and leave balances (only on payslips that have them).
  const extras = savedExtras(v.id);
  const balances = balancesOf(extras);
  const earnings = [
    ['Ordinary Hours', formatHrs(ordinaryHoursShown(v.ordinaryHours, extras)), rateText(v, v.ordinaryRate), money(v.ordinaryPay)],
    ['Overtime', formatHrs(overtimeHoursShown(v.overtimeHours, extras)), v.salaried ? '—' : rateText(v, v.overtimeRate), money(v.overtimePay)],
    ...extraRows(extras).map((r) => [esc(r.label), r.hours, r.rate, money(r.amount)]),
    ['Allowances', '—', '—', money(v.allowances)],
  ];
  const leaveHtml = balances
    ? `<div class="card"><h2>Leave balances</h2><table><tr><td>Annual leave</td><td class="num">${hoursText(balances.annual)} (${esc(daysText(balances.annual))})</td></tr><tr><td>Sick &amp; carer’s leave</td><td class="num">${hoursText(balances.sick)} (${esc(daysText(balances.sick))})</td></tr></table><div class="muted">After this pay, once it’s marked as paid.</div></div>`
    : '';
  // United Kingdom: PAYE income tax and employee National Insurance on separate lines.
  const uk = isUkBusiness(business);
  const ukTax = `Income tax (PAYE${v.record.taxCode ? `, ${esc(v.record.taxCode)}` : ''}${v.record.taxPeriod ? ` ${esc(v.record.taxPeriod)}` : ''})`;
  const deductions = uk
    ? [
        [ukTax, money(v.tax)],
        ['Employee National Insurance', money(v.record.employeeNi)],
        ['Other Deductions', money(v.otherDeductions)],
      ]
    : [
        ['PAYG Tax', money(v.tax)],
        ['Other Deductions', money(v.otherDeductions)],
      ];
  const logo = business?.logo
    ? `<img class="logo" src="${esc(business.logo)}" alt="">`
    : `<div class="logo logo-blank">${esc((business?.businessName ?? 'N').trim().charAt(0).toUpperCase())}</div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, Helvetica, Arial, sans-serif; color: #0F172A; font-size: 12px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 14px; }
    h1 { font-size: 24px; margin: 0; }
    .muted { color: #64748B; }
    .card { border: 1px solid #E6E9EF; border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; }
    .period { display: flex; justify-content: space-between; align-items: center; }
    .period-range { font-size: 15px; font-weight: 700; }
    .badge { background: #E8F7EE; color: #16A34A; font-weight: 700; font-size: 11px; padding: 3px 10px; border-radius: 999px; }
    .parties { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
    .biz { display: flex; align-items: center; gap: 10px; }
    .logo { width: 48px; height: 48px; border-radius: 10px; object-fit: contain; }
    .logo-blank { background: #EAF1FF; color: #2563EB; font-size: 22px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
    .biz-name { font-size: 15px; font-weight: 700; }
    .person { text-align: right; }
    .person-name { font-size: 15px; font-weight: 700; }
    .summary { display: flex; background: #E8F7EE; border-radius: 12px; padding: 14px 8px; margin-bottom: 12px; }
    .summary div { flex: 1; text-align: center; }
    .summary .label { color: #166534; font-size: 11px; }
    .summary .value { color: #16A34A; font-size: 18px; font-weight: 800; margin-top: 2px; }
    .summary .sub { color: #166534; font-size: 10px; margin-top: 2px; }
    h2 { font-size: 13px; margin: 0 0 8px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; color: #64748B; padding: 6px 4px; border-bottom: 1px solid #E6E9EF; }
    td { padding: 7px 4px; border-bottom: 1px solid #F1F5F9; }
    .num { text-align: right; white-space: nowrap; }
    .total td { font-weight: 700; border-bottom: none; border-top: 1px solid #E6E9EF; }
    .note { font-size: 10px; color: #64748B; margin-top: 6px; }
    .net { display: flex; justify-content: space-between; align-items: center; background: #16A34A; color: #fff; border-radius: 12px; padding: 16px 18px; }
    .net .label { font-size: 14px; font-weight: 600; }
    .net .value { font-size: 26px; font-weight: 800; }
  </style></head><body>
    <div class="top"><h1>Payslip</h1><div class="muted">${v.paid ? 'Paid' : 'Pay date'} ${esc(formatShortDate(v.paidAt))}${v.payrollLabel ? ` · ${esc(v.payrollLabel)}` : ''}</div></div>

    <div class="card period">
      <div><div class="period-range">${esc(v.rangeLabel)}</div><div class="muted">${esc(v.frequency)} pay period${v.payrollLabel ? ` · ${esc(v.payrollLabel)}` : ''}</div></div>
      <div style="text-align:right"><span class="badge">${v.paid ? 'Paid' : 'Processing'}</span><div class="muted" style="margin-top:4px">${v.paid ? 'Paid on' : 'Pay date'} ${esc(formatShortDate(v.paidAt))}</div></div>
    </div>

    <div class="card parties">
      <div class="biz">${logo}<div class="biz-name">${esc(business?.businessName ?? '')}</div></div>
      <div class="person">
        <div class="person-name">${esc(person.name)}</div>
        <div class="muted">${esc(person.position || '—')}</div>
        <div class="muted">Employee ID: ${esc(person.employeeId)}</div>
      </div>
    </div>

    <div class="summary">
      <div><div class="label">Total Pay</div><div class="value">${money(v.totalEarnings)}</div></div>
      <div><div class="label">Total Hours</div><div class="value">${formatHrs(v.totalHours)}</div><div class="sub">incl. ${formatHrs(v.overtimeHours)} hrs overtime</div></div>
      <div><div class="label">Avg. Hourly Rate</div><div class="value">${v.avgHourlyRate === null ? '—' : money(v.avgHourlyRate)}</div></div>
    </div>

    <div class="card">
      <h2>Earnings</h2>
      <table>
        <thead><tr><th>Description</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
        <tbody>
          ${earnings.map((r) => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td class="num">${r[2]}</td><td class="num">${r[3]}</td></tr>`).join('')}
          <tr class="total"><td>Total Earnings</td><td class="num">${formatHrs(v.totalHours)}</td><td></td><td class="num">${money(v.totalEarnings)}</td></tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2>Deductions</h2>
      <table>
        <thead><tr><th>Description</th><th class="num">Amount</th></tr></thead>
        <tbody>
          ${deductions.map((r) => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td></tr>`).join('')}
          <tr class="total"><td>Total Deductions</td><td class="num">${money(v.totalDeductions)}</td></tr>
        </tbody>
      </table>
      ${
        businessUsesSuper(business)
          ? `<table style="margin-top:8px"><tbody>
        <tr><td>Superannuation (${Math.round(superRateOf(business) * 10000) / 100}%)</td><td class="num">${money(v.super)}</td></tr>
      </tbody></table>`
          : ''
      }
      ${
        uk
          ? `<table style="margin-top:8px"><tbody>
        <tr><td>Employer National Insurance (paid by your employer, not taken from your pay)</td><td class="num">${money(v.record.employerNi)}</td></tr>
      </tbody></table>`
          : ''
      }
      <div class="note">${uk ? esc(UK_TAX_NOTE) : TAX_ESTIMATE_NOTE}${businessUsesSuper(business) ? ' Superannuation is paid by your employer on top of your pay. It is not taken out of your net pay.' : ''}</div>
    </div>

    ${leaveHtml}
    <div class="net"><div class="label">Net Pay</div><div class="value">${money(v.net)}</div></div>
  </body></html>`;
}

export function downloadPayslip(v: PayslipView, business: BusinessProfile | null, person: PayslipPerson) {
  return sharePdf(buildPayslipHtml(v, business, person), v.fileName);
}
