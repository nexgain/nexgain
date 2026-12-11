// What happens after someone logs in (or reopens the app while logged in):
// load their data from the database and listen for live changes. Cleared on log out.
import { clearAiInsights, loadAiInsights } from '@/data/ai-insights';
import { loadSavedChats, resetChats } from '@/data/ai-chat';
import { availabilityStore } from '@/data/availability';
import { clearBank, loadBank } from '@/data/bank';
import { businessStore, clearBusiness, loadMyBusiness } from '@/data/business';
import { clearBusinessApps, loadBusinessApps } from '@/data/business-apps';
import { eventsStore, loadEvents } from '@/data/calendar';
import { clearConnectedAccounts, loadConnectedAccounts } from '@/data/connected-accounts';
import { clientsStore, loadClients } from '@/data/clients';
import { clearContractorInvoices, loadContractorInvoices } from '@/data/contractor-invoices';
import { jobsStore, loadJobs, loadMyAssignedJobs } from '@/data/jobs';
import { clockStore, loadClockSessions } from '@/data/clock-records';
import { currentEmployeeStore } from '@/data/current-employee';
import { invitesStore, loadInvites } from '@/data/employee-invites';
import { expensesStore, loadExpenses } from '@/data/finance';
import { applyRemoteDoc, clearBusinessPayment, clearDocs, loadBusinessPayment, loadDocs } from '@/data/invoices';
import { clearEmployeeSuper, loadEmployeeSuper, loadSuperSettings } from '@/data/employee-super';
import { employeesStore, isContractor, loadOwnProfile, loadTeam } from '@/data/employees';
import { jobReportsStore } from '@/data/job-reports';
import { clearMoneySorting, processBank } from '@/data/money-sorting';
import { clearReceipts, loadReceipts } from '@/data/receipts';
import { clearNotifications, loadNotifications, subscribeToNotifications } from '@/data/notifications';
import { clearMessages, loadInbox, subscribeToMessages } from '@/data/messages';
import { loadPayRuns, payRunsStore } from '@/data/pay-runs';
import { loadPayslips, payslipsStore } from '@/data/payroll';
import { qualificationsStore } from '@/data/qualifications';
import { clearLeave, loadLeave } from '@/data/leave/store';
import { contractorsOf, coverStore, insuranceStore, loadCover } from '@/data/contractors';
import { clearReminders, loadReminders } from '@/data/reminders';
import { loadShifts, shiftsStore } from '@/data/shifts';
import { loadSuperPayments, superPaymentsStore } from '@/data/super-payments';
import { registerForPush } from '@/lib/push';
import { supabase } from '@/lib/supabase';

let stopListening: (() => void)[] = [];
let activeUserId: string | null = null;
let loading: Promise<void> | null = null;

/** Loads everything for this user (safe to call repeatedly; only loads once). */
export function startSession(userId: string) {
  if (activeUserId === userId && loading) return loading;
  endSession();
  activeUserId = userId;
  loading = load(userId);
  return loading;
}

/** Loads again from scratch, e.g. once sign-up has created the business or employee profile. */
export async function reloadSession() {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;
  endSession();
  await startSession(data.user.id);
}

/** Runs a reload, keeping what's on screen if it fails (e.g. no internet). */
const refresh = (load: () => Promise<unknown>) => () => {
  load().catch(() => {});
};

async function load(userId: string) {
  const { data: role } = await supabase.rpc('my_role');
  const business = await loadMyBusiness();
  const businessName = business?.businessName ?? '';

  if (role === 'owner' && business?.id) {
    const businessId = business.id;
    // Contractors' licence and insurance expiry dates (the Contractors page badges).
    const loadContractorCover = () => loadCover(contractorsOf(employeesStore.get()).map((e) => e.id));
    const reloadCover = refresh(loadContractorCover);
    // Saving super details also updates the employee, so this reloads them too (the owner's Super page updates by itself).
    const reloadTeamAndCover = refresh(() =>
      Promise.all([loadTeam(businessId, businessStore.get()?.businessName ?? businessName), loadInvites(), loadEmployeeSuper()]).then(loadContractorCover),
    );
    await Promise.all([
      loadTeam(businessId, businessName).then(reloadCover),
      loadInvites().catch(() => {}),
      loadDocs().catch(() => {}),
      loadBusinessPayment().catch(() => {}),
      loadBusinessApps().catch(() => {}),
      loadConnectedAccounts().catch(() => {}),
      loadExpenses().catch(() => {}),
      loadBank().catch(() => {}),
      loadReceipts().catch(() => {}),
      loadNotifications(null),
      loadShifts().catch(() => {}),
      loadClockSessions().catch(() => {}),
      loadPayslips().catch(() => {}),
      loadPayRuns().catch(() => {}),
      loadSuperPayments().catch(() => {}),
      loadEmployeeSuper().catch(() => {}),
      loadSuperSettings().catch(() => {}),
      loadClients().catch(() => {}),
      loadJobs().catch(() => {}),
      loadReminders().catch(() => {}),
      loadEvents().catch(() => {}),
      loadContractorInvoices().catch(() => {}),
      // Leave & Pay Rates, leave and balances (nothing until the leave database update has run).
      loadLeave(businessId).catch(() => {}),
      loadAiInsights().catch(() => {}),
      loadSavedChats(userId),
    ]);
    // Sort new bank transactions and match payments to invoices (needs the invoices and team loaded first).
    processBank().catch(() => {});
    stopListening.push(subscribeToNotifications(userId, null));

    // Changes made on employees' phones (joining, availability, clock in/out) appear straight away.
    const filter = `business_id=eq.${businessId}`;
    const live = supabase
      .channel(`business-${businessId}`)
      // (Someone becoming or no longer being a contractor changes the Contractors page badges too.)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employees', filter }, reloadTeamAndCover)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_qualifications', filter }, reloadCover)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contractor_insurances', filter }, reloadCover)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_invites', filter }, refresh(loadInvites))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clock_sessions', filter }, refresh(loadClockSessions))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts', filter }, refresh(loadShifts))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payslips', filter }, refresh(loadPayslips))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pay_runs', filter }, refresh(loadPayRuns))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'super_payments', filter }, refresh(loadSuperPayments))
      // Jobs change when shifts are linked to them (Assigned) and when they're booked or moved.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jobs', filter }, refresh(loadJobs))
      // Reminders sent by the server (Scheduled -> Sent / Couldn't send).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'job_reminders', filter }, refresh(loadReminders))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events', filter }, refresh(loadEvents))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contractor_invoices', filter }, refresh(loadContractorInvoices))
      // The AI health check finished (every morning, or after Refresh).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ai_insights', filter }, refresh(loadAiInsights))
      // Customers accepting or declining quotes online, and quotes being booked as jobs.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales_docs', filter }, (payload) =>
        applyRemoteDoc(payload.eventType, (payload.eventType === 'DELETE' ? payload.old : payload.new) as Parameters<typeof applyRemoteDoc>[1]),
      )
      .subscribe();
    stopListening.push(() => {
      supabase.removeChannel(live);
    });
  } else if (role === 'employee') {
    const me = await loadOwnProfile(userId, businessName);
    currentEmployeeStore.set(me);
    await Promise.all([
      loadNotifications(me?.id ?? null),
      loadShifts().catch(() => {}),
      loadClockSessions().catch(() => {}),
      loadPayslips().catch(() => {}),
      loadSuperPayments().catch(() => {}),
      loadEmployeeSuper().catch(() => {}),
      loadSuperSettings().catch(() => {}),
      loadMyAssignedJobs().catch(() => {}),
      // Only contractors can see any (the database returns none for other workers).
      isContractor(me) ? loadContractorInvoices().catch(() => {}) : Promise.resolve(),
      // Their own leave and balances (contractors have none).
      me && !isContractor(me) ? loadLeave(me.businessId).catch(() => {}) : Promise.resolve(),
    ]);

    // A new roster or pay notification means there's something new to show.
    stopListening.push(
      subscribeToNotifications(userId, me?.id ?? null, (n) => {
        if (n.type === 'roster_published' || n.type === 'shift_changed') {
          refresh(loadShifts)();
          refresh(loadMyAssignedJobs)();
        }
        if (n.type === 'payslip_available') {
          refresh(loadPayslips)();
          // Paid: leave earned this pay run is now on their balance.
          if (me && !isContractor(me)) refresh(() => loadLeave(me.businessId))();
        }
        if (n.type === 'invoice_status') refresh(loadContractorInvoices)();
      }),
    );

    if (me) {
      // The owner changing their details (e.g. position or pay rate) shows straight away.
      const live = supabase
        .channel(`employee-${me.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'employees', filter: `id=eq.${me.id}` }, async () => {
          const updated = await loadOwnProfile(userId, businessStore.get()?.businessName ?? businessName).catch(() => null);
          if (updated) {
            // Switched to or from Contractor: the invoice tabs appear or disappear to match.
            const wasContractor = isContractor(currentEmployeeStore.get());
            currentEmployeeStore.set(updated);
            if (isContractor(updated) && !wasContractor) refresh(loadContractorInvoices)();
            if (!isContractor(updated)) clearContractorInvoices();
          }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts', filter: `business_id=eq.${me.businessId}` }, () => {
          refresh(loadShifts)();
          refresh(loadMyAssignedJobs)();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payslips', filter: `employee_id=eq.${me.id}` }, refresh(loadPayslips))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'super_payments', filter: `employee_id=eq.${me.id}` }, refresh(loadSuperPayments))
        .subscribe();
      stopListening.push(() => {
        supabase.removeChannel(live);
      });
    }
  }

  // Messages (owners and current workers, every system): the inbox, live
  // messages and read receipts, and this phone's notifications.
  if (role === 'owner' || role === 'employee') {
    loadInbox().catch(() => {});
    stopListening.push(subscribeToMessages(userId));
    registerForPush().catch((e) => console.warn('Notifications not set up:', e instanceof Error ? e.message : e));
  }
}

export function endSession() {
  stopListening.forEach((stop) => stop());
  stopListening = [];
  activeUserId = null;
  loading = null;
  clearBusiness();
  employeesStore.set([]);
  invitesStore.set([]);
  clearDocs();
  clearBusinessPayment();
  clearBusinessApps();
  clearConnectedAccounts();
  expensesStore.set([]);
  clearBank();
  clearReceipts();
  qualificationsStore.set({});
  insuranceStore.set({});
  clearLeave();
  coverStore.set([]);
  currentEmployeeStore.set(null);
  clearNotifications();
  shiftsStore.set([]);
  clockStore.set([]);
  payslipsStore.set([]);
  payRunsStore.set([]);
  superPaymentsStore.set([]);
  availabilityStore.set({});
  jobReportsStore.set([]);
  clientsStore.set([]);
  clearContractorInvoices();
  clearAiInsights();
  resetChats();
  clearMoneySorting();
  clearEmployeeSuper();
  jobsStore.set([]);
  clearReminders();
  eventsStore.set([]);
  clearMessages();
}
