// NexGain Real Estate, agent side: Profile (/realestate/me), in place of "More".
//   Real estate licence / registration: number, state, expiry and a photo of it
//     (saved with their licences & qualifications; the agent and the owner get a
//     reminder 30 days before it expires).
//   How they're paid: pay type, commission split (and tiers), retainer and
//     bonuses, read-only: only the owner can change these.
//   Then the usual profile pages (personal details, bank, tax, super...), Log
//   Out and Delete Account, the same as every system.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DeleteAccountButton } from '@/components/account/delete-account';
import { Avatar, Card, EmployeeScreen, IconBadge, ListRow } from '@/components/employee/ui';
import { EmployeeColors as E } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { employeeInitials, useCurrentEmployee } from '@/data/current-employee';
import { ACCOUNT_SECTIONS } from '@/data/employee-account';
import { formatMoney } from '@/data/payroll';
import { loadQualifications, useQualifications } from '@/data/qualifications';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';

import { PAY_TYPE_HELP, PAY_TYPE_LABEL, useRealEstate } from '../data/realestate';
import { agentMissingText, useMyRecord } from './listing-edit-screen';
import { EmployeeLegalCard } from '@/components/legal/legal-link';

const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;
export const LICENCE_PREFIX = 'Real estate licence';

const LOGOUT = { ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' } as const;
const LICENCE = { ios: 'checkmark.seal.fill', android: 'verified', web: 'verified' } as const;

export function AgentProfileScreen() {
  const me = useCurrentEmployee();
  const agent = useMyRecord();
  const re = useRealEstate();
  const qualifications = useQualifications(me?.id);
  const [state, setState] = useState<(typeof STATES)[number]>('NSW');
  useEffect(() => {
    if (me?.id) loadQualifications(me.id).catch(() => {});
  }, [me?.id]);
  const licences = (qualifications ?? []).filter((q) => q.name.toLowerCase().startsWith(LICENCE_PREFIX.toLowerCase()));
  const today = new Date();
  const soon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
  // Their own profile pages, without Availability (agents book their own schedule).
  const sections = ACCOUNT_SECTIONS.filter((s) => s.id !== 'availability');

  return (
    <EmployeeScreen title="Profile">
      <Card style={styles.profileCard}>
        <Avatar initials={employeeInitials(me)} size={60} />
        <View style={styles.flex}>
          <Text style={styles.name}>{me ? `${me.firstName} ${me.lastName}` : 'Your name'}</Text>
          <Text style={styles.muted}>{agent?.role ?? me?.role ?? ''}</Text>
        </View>
      </Card>

      <Text style={styles.section}>Real estate licence</Text>
      <Card style={styles.pad}>
        {licences.length === 0 ? (
          <>
            <Text style={styles.muted}>Add your licence or registration: its number, state and expiry date, and a photo of it. You and your agency get a reminder 30 days before it expires.</Text>
            <View style={styles.chips}>
              {STATES.map((st) => (
                <Pressable key={st} onPress={() => setState(st)} accessibilityRole="radio" accessibilityState={{ selected: state === st }} style={[styles.chip, state === st && styles.chipOn]}>
                  <Text style={[styles.chipText, state === st && styles.chipTextOn]}>{st}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => router.push({ pathname: '/add-qualification', params: { name: `${LICENCE_PREFIX} (${state})` } } as never)} accessibilityRole="button" style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
              <Text style={styles.buttonText}>Add my {state} licence</Text>
            </Pressable>
          </>
        ) : (
          licences.map((q, i) => {
            const expired = !!q.expiryDate && q.expiryDate < today;
            const expiring = !expired && !!q.expiryDate && q.expiryDate <= soon;
            return (
              <View key={q.id} style={[styles.gap, i > 0 && styles.divider]}>
                <ListRow
                  icon={<IconBadge name={LICENCE} color={expired ? E.danger : expiring ? E.warning : E.success} background={expired ? E.dangerSoft : expiring ? E.warningSoft : E.successSoft} />}
                  title={q.name}
                  subtitle={[q.licenceNumber ? `No. ${q.licenceNumber}` : 'Number not added', q.expiryDate ? `${expired ? 'Expired' : 'Expires'} ${q.expiryDate.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'No expiry date', q.document ? 'photo added' : 'no photo'].join(' · ')}
                  onPress={() => router.push({ pathname: '/add-qualification', params: { id: q.id } } as never)}
                />
                {expired || expiring ? <Text style={[styles.muted, { color: expired ? E.danger : E.warning }]}>{expired ? 'Your licence has expired. Renew it, then tap it to update the expiry date and photo.' : 'Expires within 30 days: renew it soon.'}</Text> : null}
              </View>
            );
          })
        )}
      </Card>

      <Text style={styles.section}>How you’re paid</Text>
      <Card style={styles.pad}>
        {agent ? (
          <>
            <Line label="Role" value={agent.role} />
            <Line label="Pay type" value={PAY_TYPE_LABEL[agent.payType]} />
            {agent.payType === 'salary_commission' ? <Line label="Base salary" value={`${formatMoney(agent.baseSalaryAnnual)} per year`} /> : null}
            {agent.payType === 'retainer' ? <Line label="Retainer" value={`${formatMoney(agent.retainerWeekly)} per week${agent.retainerMode === 'draw' ? ' (a draw against commission)' : ''}`} /> : null}
            {agent.workerGroup === 'agent' ? <Line label="Commission split" value={`${agent.splitPercent}% of the agency fee`} /> : null}
            {agent.tiers.map((t) => (
              <Line key={t.from} label="Tier" value={`${t.percent}% after ${formatMoney(t.from, { cents: false })} in fees this year`} />
            ))}
            {agent.leaseBonus ? <Line label="New lease bonus" value={formatMoney(agent.leaseBonus)} /> : null}
            {agent.managementBonus ? <Line label="New management bonus" value={formatMoney(agent.managementBonus)} /> : null}
            <Text style={styles.muted}>{PAY_TYPE_HELP[agent.payType]}</Text>
            <Text style={styles.small}>Only your agency can change these. Commission is payable on settlement.</Text>
          </>
        ) : (
          <Text style={styles.muted}>{agentMissingText(re)}</Text>
        )}
      </Card>

      <Card>
        {sections.map((section, i) => (
          <ListRow
            key={section.id}
            icon={<IconBadge name={section.icon} />}
            title={section.title}
            subtitle={section.subtitle}
            showDivider={i > 0}
            onPress={() => router.push((section.href ?? { pathname: '/account/[section]', params: { section: section.id } }) as never)}
          />
        ))}
      </Card>

      {/* Terms of Service, Worker Terms, Privacy Policy (src/constants/legal). */}
      <EmployeeLegalCard />
      <Card style={styles.logout}>
        <ListRow
          icon={<IconBadge name={LOGOUT} color={E.danger} background={E.dangerSoft} />}
          title="Log Out"
          showChevron={false}
          destructive
          onPress={async () => {
            await logOut();
            router.replace('/');
          }}
        />
      </Card>
      {/* Permanently deletes this account (asks twice first). */}
      <DeleteAccountButton audience="employee" />
    </EmployeeScreen>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, padding: Spacing.three },
  name: { color: E.text, fontSize: 20, fontWeight: '700' },
  section: { color: E.text, fontSize: 16, fontWeight: '700', marginTop: Spacing.two },
  pad: { padding: Spacing.three, gap: Spacing.two },
  gap: { gap: 4 },
  muted: { color: E.textSecondary, fontSize: 13, lineHeight: 18 },
  small: { color: E.textMuted, fontSize: 12 },
  line: { flexDirection: 'row', gap: Spacing.two },
  label: { width: 130, color: E.textSecondary, fontSize: 14 },
  value: { flex: 1, color: E.text, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: E.border, backgroundColor: E.card, justifyContent: 'center' },
  chipOn: { backgroundColor: E.primary, borderColor: E.primary },
  chipText: { color: E.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: E.onPrimary },
  button: { minHeight: 46, borderRadius: Radius.medium, backgroundColor: E.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: E.onPrimary, fontSize: 15, fontWeight: '700' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: E.divider, paddingTop: Spacing.two },
  logout: { marginTop: Spacing.three },
  pressed: { opacity: 0.7 },
});
