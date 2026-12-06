// Supabase Edge Function: Single Touch Payroll (Australia only, all five systems).
//
// POST { action, ... } from the signed-in owner:
//   info           -> the SSP's name / ABN and mode (for the setup wizard)
//   subscription   -> creates (once) and returns this business's Software ID (SSID)
//   preview        -> builds the report exactly as it would be sent (TFNs masked)
//                     and the checks: { report, issues, late, totalsOk }
//   send           -> MFA + declaration required; builds the report again on the
//                     server, checks it, saves it (masked, can't be changed),
//                     adds TFNs, sends it through the SSP and saves the result.
//   status         -> asks the SSP about reports still waiting for the ATO
//   void           -> MFA required; marks a pay run as a mistake (left out of
//                     year-to-date totals, then a correction is sent)
//
// Report kinds: pay_event (one pay run, on or before pay day), update (fixes
// year-to-date totals), correction (after a pay run is marked as a mistake),
// finalisation (end of year, or when someone leaves). Contractors are never
// included (they're paid by invoice).
//
// TFNs: decrypted only here (stp_tfns_as_service), only while sending, never
// logged, never returned, and saved masked. The full TFN never reaches the app.
// Setup: deploy as "stp" with "Verify JWT" ON (the default). Secrets: see
// _shared/stp/ssp-adapter.ts (mock mode needs none).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { adminDb, CORS, reply } from '../_shared/connections.ts';
import {
  financialYearOf,
  financialYearRange,
  maskReport,
  payeeOf,
  totalsAddUp,
  validateReport,
  yearToDate,
  EMPTY_AMOUNTS,
  type PayslipForStp,
  type StpBusiness,
  type StpEmployee,
  type StpKind,
  type StpReport,
} from '../_shared/stp/report.ts';
import { checkStatus, createSubscription, sendPayEvent, sendUpdateEvent, softwareDetails, sspDetails, stpMode } from '../_shared/stp/ssp-adapter.ts';
import type { CessationReason, IncomeType, Residency, TfnExemption } from '../_shared/stp/codes.ts';

type Body = {
  action?: string;
  kind?: StpKind;
  payRunId?: string;
  financialYear?: number;
  employeeIds?: string[];
  zeroEmployeeIds?: string[];
  declaration?: { name?: string; accepted?: boolean };
  reason?: string;
};

type Ctx = { db: SupabaseClient; userId: string; mfa: boolean; business: { id: string; name: string; abn: string; email: string; phone: string; owner_name: string } };

const round = (n: number) => Math.round(n * 100) / 100;
const todayKey = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });

/** The "aal" claim: aal2 = the owner passed MFA in this session. (The token itself was checked by getUser.) */
function aalOf(jwt: string) {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return (JSON.parse(atob(part)) as { aal?: string }).aal ?? 'aal1';
  } catch {
    return 'aal1';
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  const db = adminDb();
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  const user = auth.user;
  if (!user || !jwt) return reply(401, { error: 'not_signed_in', message: 'Please log in again.' });

  const { data: business } = await db.from('businesses').select('id, name, abn, country, business_email, phone, owner_name').eq('owner_id', user.id).maybeSingle();
  if (!business) return reply(403, { error: 'not_owner', message: 'Only the business owner can do this.' });
  if (business.country !== 'AU') return reply(403, { error: 'not_au', message: 'Single Touch Payroll is for Australian businesses only.' });

  const body = (await req.json().catch(() => ({}))) as Body;
  const ctx: Ctx = {
    db,
    userId: user.id,
    mfa: aalOf(jwt) === 'aal2',
    business: {
      id: business.id,
      name: business.name ?? '',
      abn: business.abn ?? '',
      email: business.business_email || user.email || '',
      phone: business.phone ?? '',
      owner_name: business.owner_name ?? '',
    },
  };

  try {
    switch (body.action) {
      case 'info':
        return reply(200, { ssp: sspDetails(), software: softwareDetails(), mode: stpMode() });
      case 'subscription':
        return reply(200, await subscription(ctx));
      case 'preview': {
        const built = await build(ctx, body);
        if ('error' in built) return reply(400, built);
        return reply(200, { report: maskReport(built.report), issues: built.issues, late: built.late, totalsOk: built.totalsOk, alreadySent: built.alreadySent });
      }
      case 'send':
        return await send(ctx, body);
      case 'status':
        return reply(200, { updated: await refreshStatuses(ctx) });
      case 'void':
        return await voidPayRun(ctx, body);
      default:
        return reply(400, { error: 'unknown_action', message: 'Unknown request.' });
    }
  } catch (e) {
    // Messages only (never report contents, TFNs or pay amounts).
    console.error('stp:', body.action, e instanceof Error ? e.message : 'error');
    const notReady = e instanceof Error && /could not find|does not exist|schema cache/i.test(e.message);
    return reply(500, {
      error: notReady ? 'not_ready' : 'failed',
      message: notReady ? 'STP isn’t switched on yet (the database update hasn’t been run).' : e instanceof Error && /SSP|sending service|PRODUCT_ID/.test(e.message) ? e.message : 'Something went wrong. Please try again.',
    });
  }
});

// ---------------------------------------------------------------------------

async function settingsOf(ctx: Ctx) {
  const { data, error } = await ctx.db.from('stp_settings').select('*').eq('business_id', ctx.business.id).maybeSingle();
  if (error) throw error;
  return data as null | {
    bms_id: string; abn: string; branch: string; legal_name: string; contact_name: string; contact_phone: string;
    contact_email: string; ssid: string | null; setup_completed_at: string | null;
  };
}

async function subscription(ctx: Ctx) {
  let s = await settingsOf(ctx);
  if (!s) {
    const { error } = await ctx.db.from('stp_settings').insert({ business_id: ctx.business.id, abn: ctx.business.abn, legal_name: ctx.business.name });
    if (error) throw error;
    s = await settingsOf(ctx);
  }
  if (s?.ssid) return { ssid: s.ssid, ssp: sspDetails() };
  const ssid = await createSubscription({ id: ctx.business.id, abn: s?.abn || ctx.business.abn, legalName: s?.legal_name || ctx.business.name });
  const { error } = await ctx.db.from('stp_settings').update({ ssid, ssp_name: sspDetails().name }).eq('business_id', ctx.business.id);
  if (error) throw error;
  await audit(ctx, 'ssid_created', null, { mode: stpMode() });
  return { ssid, ssp: sspDetails() };
}

async function audit(ctx: Ctx, action: string, employeeId: string | null, details: Record<string, unknown>) {
  await ctx.db.from('stp_audit_log').insert({ business_id: ctx.business.id, user_id: ctx.userId, action, employee_id: employeeId, details });
}

type EmployeeRow = {
  id: string; full_name: string; email: string | null; date_of_birth: string | null; start_date: string | null;
  employment_type: string | null; tax_free_threshold: boolean | null; employee_private: { has_tfn: boolean } | { has_tfn: boolean }[] | null;
};
type StpRow = {
  employee_id: string; first_name: string; middle_name: string; family_name: string; address_line1: string; address_line2: string;
  suburb: string; state: string; postcode: string; country: string; residency: Residency; tfn_exemption: TfnExemption | null;
  study_loan: boolean; salary_basis: 'F' | 'P' | null; income_type: IncomeType | null; end_date: string | null; cessation_reason: CessationReason | null;
};

function toStpEmployee(e: EmployeeRow, s: StpRow | undefined): StpEmployee {
  const parts = e.full_name.trim().split(/\s+/);
  const priv = Array.isArray(e.employee_private) ? e.employee_private[0] : e.employee_private;
  return {
    employeeId: e.id,
    payrollId: `NG-${e.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
    firstName: s?.first_name || parts[0] || '',
    middleName: s?.middle_name ?? '',
    familyName: s?.family_name || parts.slice(1).join(' '),
    dateOfBirth: e.date_of_birth,
    address: {
      line1: s?.address_line1 ?? '', line2: s?.address_line2 ?? '', suburb: s?.suburb ?? '',
      state: s?.state ?? '', postcode: s?.postcode ?? '', country: s?.country ?? 'AU',
    },
    email: e.email ?? '',
    startDate: e.start_date,
    endDate: s?.end_date ?? null,
    cessationReason: s?.cessation_reason ?? null,
    employmentType: e.employment_type ?? '',
    salaryBasis: s?.salary_basis ?? null,
    residency: s?.residency ?? 'resident',
    claimsTaxFreeThreshold: e.tax_free_threshold ?? true,
    studyLoan: s?.study_loan ?? false,
    hasTfn: priv?.has_tfn ?? false,
    tfnExemption: s?.tfn_exemption ?? null,
    incomeType: s?.income_type ?? null,
  };
}

/** Builds the report from what's saved (payslips are the single source of truth). */
async function build(ctx: Ctx, body: Body): Promise<
  | { error: string; message: string }
  | { report: StpReport; issues: ReturnType<typeof validateReport>; late: boolean; totalsOk: boolean; alreadySent: boolean; payRunId: string | null; employees: StpEmployee[] }
> {
  const kind: StpKind = body.kind ?? 'pay_event';
  const s = await settingsOf(ctx);
  const today = todayKey();

  let run: { id: string; pay_date: string; period_start: string; period_end: string } | null = null;
  if (kind === 'pay_event' || kind === 'correction') {
    if (!body.payRunId) return { error: 'no_pay_run', message: 'Choose a pay run.' };
    const { data } = await ctx.db.from('pay_runs').select('id, pay_date, period_start, period_end').eq('id', body.payRunId).eq('business_id', ctx.business.id).maybeSingle();
    if (!data) return { error: 'no_pay_run', message: 'That pay run wasn’t found.' };
    run = data;
  }
  const fy = run ? financialYearOf(run.pay_date) : body.financialYear ?? financialYearOf(today);
  const { start, end } = financialYearRange(fy);
  // Updates and finalisations are dated today, or the last day of a year that has ended.
  // TODO(ATO): confirm the pay/update date to use for a finalisation sent after 30 June.
  const reportDate = run && kind === 'pay_event' ? run.pay_date : today > end ? end : today;

  const [{ data: emps, error: e1 }, { data: stpRows, error: e2 }, { data: slips, error: e3 }, { data: voided, error: e4 }, { data: arrangements }, { data: abnRows }] = await Promise.all([
    ctx.db.from('employees').select('id, full_name, email, date_of_birth, start_date, employment_type, tax_free_threshold, employee_private(has_tfn)').eq('business_id', ctx.business.id),
    ctx.db.from('employee_stp').select('*').eq('business_id', ctx.business.id),
    ctx.db.from('payslips').select('id, employee_id, pay_run_id, pay_date, period_start, period_end, gross, ordinary_pay, overtime_pay, tax, super').eq('business_id', ctx.business.id).gte('pay_date', start).lte('pay_date', end),
    ctx.db.from('stp_voided_pay_runs').select('pay_run_id').eq('business_id', ctx.business.id),
    // NexGain Bookings pay arrangements (missing until that update is run: then nobody has one).
    ctx.db.from('worker_pay_arrangements').select('employee_id, commission_kind, commission_basis').eq('business_id', ctx.business.id),
    // NexGain Bookings: "working under an ABN?" (missing until that update is run).
    ctx.db.from('employees').select('id, has_abn').eq('business_id', ctx.business.id),
  ]);
  const hasAbn = new Map(((abnRows ?? []) as { id: string; has_abn: boolean | null }[]).map((r) => [r.id, r.has_abn]));
  const arrangementOf = new Map(((arrangements ?? []) as { employee_id: string; commission_kind: string | null; commission_basis: string | null }[]).map((a) => [a.employee_id, a]));
  if (e1 || e2 || e3 || e4) throw e1 ?? e2 ?? e3 ?? e4;
  const voidedRuns = new Set((voided ?? []).map((v: { pay_run_id: string }) => v.pay_run_id));
  if (run && kind === 'pay_event' && voidedRuns.has(run.id)) return { error: 'voided', message: 'This pay run was marked as a mistake, so it can’t be reported. Send a correction instead.' };

  // Contractors are never reported, nor (NexGain Bookings) chair renters and contractors on commission.
  // Employees on commission are reported with the full-time / part-time / casual the owner chose.
  const BASIS: Record<string, string> = { F: 'Full-time', P: 'Part-time', C: 'Casual' };
  const employeeRows = ((emps ?? []) as EmployeeRow[])
    .filter((e) => e.employment_type !== 'Contractor' && e.employment_type !== 'Chair renter')
    // Commission workers: only those who AREN'T on an ABN are employees (not answered yet = left out).
    .filter((e) => !(e.employment_type === 'Commission' && hasAbn.get(e.id) !== false))
    .map((e) => (e.employment_type === 'Commission' ? { ...e, employment_type: BASIS[arrangementOf.get(e.id)?.commission_basis ?? ''] ?? 'Commission' } : e));
  const employeeIds = new Set(employeeRows.map((e) => e.id));
  const stpById = new Map(((stpRows ?? []) as StpRow[]).map((r) => [r.employee_id, r]));
  const slipIds = (slips ?? []).map((p: { id: string }) => p.id);
  const [{ data: extras }, { data: superRows }] = slipIds.length
    ? await Promise.all([
        ctx.db.from('payslip_extras').select('payslip_id, lines').in('payslip_id', slipIds),
        ctx.db.from('super_payments').select('payslip_id, qualifying_earnings').in('payslip_id', slipIds),
      ])
    : [{ data: [] }, { data: [] }];
  const linesOf = new Map(((extras ?? []) as { payslip_id: string; lines: { kind: string; amount: number }[] }[]).map((x) => [x.payslip_id, x.lines ?? []]));
  const qualifying = new Map(((superRows ?? []) as { payslip_id: string; qualifying_earnings: number }[]).map((x) => [x.payslip_id, Number(x.qualifying_earnings)]));
  const payslips: PayslipForStp[] = ((slips ?? []) as Record<string, unknown>[])
    .filter((p) => employeeIds.has(p.employee_id as string) && p.pay_date)
    .map((p) => ({
      id: p.id as string,
      employeeId: p.employee_id as string,
      payRunId: (p.pay_run_id as string | null) ?? null,
      payDate: p.pay_date as string,
      periodStart: p.period_start as string,
      periodEnd: p.period_end as string,
      gross: Number(p.gross ?? 0),
      ordinaryPay: Number(p.ordinary_pay ?? 0),
      overtimePay: Number(p.overtime_pay ?? 0),
      tax: Number(p.tax ?? 0),
      super: Number(p.super ?? 0),
      lines: (linesOf.get(p.id as string) ?? []).map((l) => ({ kind: l.kind, amount: Number(l.amount) })),
    }));

  // Who's in the report.
  let ids: string[];
  if (run) ids = [...new Set(payslips.filter((p) => p.payRunId === run!.id).map((p) => p.employeeId))];
  else ids = [...new Set(payslips.map((p) => p.employeeId))];
  if (body.employeeIds?.length) ids = ids.filter((id) => body.employeeIds!.includes(id));
  const zero = new Set(body.zeroEmployeeIds ?? []);
  const employees = employeeRows.filter((e) => ids.includes(e.id)).map((e) => toStpEmployee(e, stpById.get(e.id)));

  const runSlips = run ? payslips.filter((p) => p.payRunId === run!.id) : [];
  const upTo = kind === 'pay_event' ? reportDate : end;
  const payees = employees.map((e) => {
    const ytd = zero.has(e.employeeId) ? EMPTY_AMOUNTS : yearToDate(payslips, e.employeeId, fy, upTo, qualifying, voidedRuns);
    // Final: the end of year finalisation, or they've left (and this pay is after their last day).
    const left = !!e.endDate && (!run || e.endDate <= run.period_end);
    const final = kind === 'finalisation' || (kind === 'pay_event' && left);
    return payeeOf(e, ytd, run ? { start: run.period_start, end: run.period_end } : { start, end: reportDate }, final);
  });

  const business: StpBusiness = {
    abn: s?.abn || ctx.business.abn,
    branch: s?.branch || '001',
    legalName: s?.legal_name || ctx.business.name,
    bmsId: s?.bms_id ?? '',
    contactName: s?.contact_name || ctx.business.owner_name,
    contactPhone: s?.contact_phone || ctx.business.phone,
    contactEmail: s?.contact_email || ctx.business.email,
    ssid: s?.ssid ?? null,
    setupComplete: !!s?.setup_completed_at,
  };
  const report: StpReport = {
    kind,
    financialYear: fy,
    payer: {
      abn: business.abn.replace(/\D/g, ''),
      branch: business.branch.padStart(3, '0'),
      bmsId: business.bmsId,
      legalName: business.legalName,
      contact: { name: business.contactName, phone: business.contactPhone, email: business.contactEmail },
    },
    payDate: reportDate,
    runDateTime: new Date().toISOString(),
    totals: kind === 'pay_event'
      ? { gross: round(runSlips.reduce((t, p) => t + p.gross, 0)), paygWithheld: round(runSlips.reduce((t, p) => t + p.tax, 0)) }
      : { gross: 0, paygWithheld: 0 },
    payees,
    declaration: { name: '', date: today, accepted: false },
    software: softwareDetails(),
  };
  const issues = validateReport(report, business, employees);
  const { data: sent } = run
    ? await ctx.db.from('stp_submissions').select('id').eq('pay_run_id', run.id).eq('kind', kind).in('status', ['sending', 'pending', 'accepted']).limit(1)
    : { data: [] };
  return {
    report,
    issues,
    late: kind === 'pay_event' && !!run && today > run.pay_date,
    totalsOk: kind !== 'pay_event' || totalsAddUp(report, runSlips),
    alreadySent: (sent ?? []).length > 0,
    payRunId: run?.id ?? null,
    employees,
  };
}

async function send(ctx: Ctx, body: Body) {
  if (!ctx.mfa) return reply(403, { error: 'mfa_required', message: 'For security, confirm it’s you with your authenticator app before sending to the ATO.' });
  const name = (body.declaration?.name ?? '').trim();
  if (!body.declaration?.accepted || name.length < 2) return reply(400, { error: 'declaration', message: 'Tick the declaration and type your full name.' });
  const built = await build(ctx, body);
  if ('error' in built) return reply(400, built);
  if (built.alreadySent && built.report.kind === 'pay_event') return reply(409, { error: 'already_sent', message: 'This pay run has already been reported. To fix it, send an update.' });
  if (built.issues.length) return reply(400, { error: 'issues', message: 'Fix the problems shown before sending.', issues: built.issues });
  if (!built.totalsOk) return reply(400, { error: 'totals', message: 'The report’s totals don’t match the payslips. Nothing was sent.' });

  const report: StpReport = { ...built.report, declaration: { name, date: todayKey(), accepted: true } };
  const masked = maskReport(report);
  // 1. Saved first (masked), so there's always a record of what was sent.
  const { data: row, error } = await ctx.db.from('stp_submissions').insert({
    business_id: ctx.business.id,
    kind: report.kind,
    financial_year: report.financialYear,
    pay_run_id: built.payRunId,
    pay_date: report.payDate,
    status: 'sending',
    mode: stpMode(),
    payload: masked,
    employee_count: report.payees.length,
    total_gross: report.totals.gross,
    total_payg: report.totals.paygWithheld,
    declared_by: ctx.userId,
    declared_name: name,
    declared_at: new Date().toISOString(),
  }).select('id').single();
  if (error) throw error;
  await audit(ctx, 'stp_sent', null, { submission_id: row.id, kind: report.kind, payees: report.payees.length, mode: stpMode() });

  // 2. TFNs added (in memory only), then sent.
  const { data: tfns, error: tfnError } = await ctx.db.rpc('stp_tfns_as_service', { p_business: ctx.business.id, p_employees: report.payees.map((p) => p.employeeId) });
  if (tfnError) throw tfnError;
  const tfnOf = new Map(((tfns ?? []) as { employee_id: string; tfn: string }[]).map((t) => [t.employee_id, t.tfn]));
  const withTfns: StpReport = { ...report, payees: report.payees.map((p) => ({ ...p, tfnOrExemption: tfnOf.get(p.employeeId) || p.tfnOrExemption })) };
  let sspId: string;
  try {
    sspId = report.kind === 'pay_event' ? await sendPayEvent(withTfns) : await sendUpdateEvent(withTfns);
  } catch (e) {
    await ctx.db.from('stp_submissions').update({ status: 'failed', messages: [{ code: 'NEXGAIN.SEND', text: e instanceof Error ? e.message : 'Couldn’t reach the sending service.', severity: 'error' }], responded_at: new Date().toISOString() }).eq('id', row.id);
    return reply(502, { error: 'send_failed', submissionId: row.id, message: 'NexGain couldn’t reach the sending service. Nothing reached the ATO, so you can try again.' });
  }
  await ctx.db.from('stp_submissions').update({ status: 'pending', ssp_submission_id: sspId }).eq('id', row.id);

  // 3. First check straight away (mock mode answers at once; live may take a while).
  const result = await checkOne(ctx, row.id, sspId);
  return reply(200, { submissionId: row.id, status: result });
}

async function checkOne(ctx: Ctx, id: string, sspId: string) {
  const r = await checkStatus(sspId);
  const now = new Date().toISOString();
  if (r.status === 'pending') {
    await ctx.db.from('stp_submissions').update({ last_checked_at: now }).eq('id', id);
  } else {
    await ctx.db.from('stp_submissions').update({ status: r.status, messages: r.messages, responded_at: now, last_checked_at: now }).eq('id', id);
    await audit(ctx, 'stp_result', null, { submission_id: id, status: r.status });
    if (r.status === 'rejected') {
      const { data: b } = await ctx.db.from('businesses').select('owner_id').eq('id', ctx.business.id).single();
      await ctx.db.from('notifications').insert({
        business_id: ctx.business.id, recipient_id: b?.owner_id, audience: 'owner', type: 'stp_rejected',
        title: 'STP report rejected', summary: 'The ATO rejected a payroll report. Open Payroll > STP history to see why and fix it.',
      });
    }
  }
  return r.status;
}

async function refreshStatuses(ctx: Ctx) {
  const { data } = await ctx.db.from('stp_submissions').select('id, ssp_submission_id').eq('business_id', ctx.business.id).eq('status', 'pending').not('ssp_submission_id', 'is', null).limit(20);
  let updated = 0;
  for (const row of (data ?? []) as { id: string; ssp_submission_id: string }[]) {
    const s = await checkOne(ctx, row.id, row.ssp_submission_id);
    if (s !== 'pending') updated++;
  }
  return updated;
}

async function voidPayRun(ctx: Ctx, body: Body) {
  if (!ctx.mfa) return reply(403, { error: 'mfa_required', message: 'Confirm it’s you with your authenticator app first.' });
  if (!body.payRunId) return reply(400, { error: 'no_pay_run', message: 'Choose a pay run.' });
  const { data: run } = await ctx.db.from('pay_runs').select('id').eq('id', body.payRunId).eq('business_id', ctx.business.id).maybeSingle();
  if (!run) return reply(404, { error: 'no_pay_run', message: 'That pay run wasn’t found.' });
  const { error } = await ctx.db.from('stp_voided_pay_runs').insert({ pay_run_id: run.id, business_id: ctx.business.id, reason: (body.reason ?? '').slice(0, 300), voided_by: ctx.userId });
  if (error && !/duplicate/i.test(error.message)) throw error;
  await audit(ctx, 'pay_run_voided', null, { pay_run_id: run.id });
  return reply(200, { voided: true });
}

