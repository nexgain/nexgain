import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar, sendInvite, StatusBadge, type ListStatus } from '@/systems/bookings/components/owner/employee-ui';
import { ScreenHeader, SummaryTile } from '@/systems/bookings/components/owner/invoices-ui';
import { Badge, Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen, StatGrid } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { contractorsOf, coverWarning, invoiceTotalsByStatus, useCover } from '@/data/contractors';
import { shareInvite, useInvites, type EmployeeInvite } from '@/data/employee-invites';
import { employeeFullName, formatAbn, isContractor, useEmployees, type Employee } from '@/data/employees';
import { formatMoney } from '@/data/payroll';

type Row =
  | { kind: 'contractor'; id: string; name: string; status: ListStatus; employee: Employee }
  | { kind: 'invite'; id: string; name: string; status: ListStatus; invite: EmployeeInvite };

// Contractors only (employment type "Contractor"): people who've joined, plus
// contractors the owner has invited who haven't signed up yet. Everyone else is
// on the Employees page. Contractors are paid by invoice, never through payroll.
export default function ContractorsScreen() {
  const contractors = contractorsOf(useEmployees());
  const invites = useInvites().filter(isContractor);
  const cover = useCover();
  const invoices = useContractorInvoices();
  const [search, setSearch] = useState('');

  const rows: Row[] = [
    ...contractors.map((employee): Row => ({ kind: 'contractor', id: employee.id, name: employeeFullName(employee), status: employee.status, employee })),
    ...invites.map((invite): Row => ({ kind: 'invite', id: invite.id, name: invite.fullName, status: 'invited', invite })),
  ];
  const query = search.trim().toLowerCase();
  const shown = rows
    .filter((r) => {
      if (!query) return true;
      const extra = r.kind === 'contractor' ? [r.employee.businessName, r.employee.email, r.employee.role, r.employee.abn] : [r.invite.email, r.invite.role];
      return [r.name, ...extra].some((v) => v.toLowerCase().includes(query));
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const warnings = contractors.filter((c) => coverWarning(cover.filter((i) => i.employeeId === c.id))).length;
  const totals = invoiceTotalsByStatus(invoices.filter((i) => contractors.some((c) => c.id === i.employeeId)));

  return (
    <OwnerScreen>
      <ScreenHeader title="Contractors" onBack={() => router.navigate('/bookings/menu')} />
      <Text style={styles.subtitle}>Your contractors, their licences and insurance, and the invoices they&apos;ve sent you.</Text>

      <View style={styles.actions}>
        <View style={styles.flex}>
          <Button
            fill
            label="Add Contractor"
            icon={{ ios: 'plus', android: 'add', web: 'add' }}
            onPress={() => router.push({ pathname: '/bookings/employees/add', params: { type: 'Contractor' } } as Href)}
          />
        </View>
        <View style={styles.flex}>
          <Button
            fill
            label="Share Invite Code"
            icon={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
            variant="secondary"
            onPress={() => shareInvite().catch(() => {})}
          />
        </View>
      </View>

      <StatGrid columns={4}>
        <SummaryTile label="Contractors" value={contractors.length} tone="blue" />
        <SummaryTile label="Licence / insurance alerts" value={warnings} tone={warnings > 0 ? 'amber' : 'green'} />
        <SummaryTile label="Paid ($)" value={Math.round(totals.paid)} tone="green" spokenLabel="Total paid in dollars" />
        <SummaryTile label="Outstanding ($)" value={Math.round(totals.outstanding)} tone={totals.overdue > 0 ? 'red' : 'amber'} spokenLabel="Total outstanding in dollars" />
      </StatGrid>

      <View style={styles.search}>
        <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} color={C.textSecondary} size={16} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search by name, business name or ABN"
          placeholderTextColor={C.textMuted}
          style={styles.searchInput}
          accessibilityLabel="Search contractors"
        />
      </View>

      <Card>
        {shown.length === 0 ? (
          <EmptyState
            icon={OwnerIcons.people}
            message={
              rows.length === 0
                ? 'No contractors yet. Tap “Add Contractor”, or share your invite code and ask them to choose Contractor when they sign up.'
                : 'No contractors match your search.'
            }
          />
        ) : (
          shown.map((row, i) => <ContractorRow key={row.id} row={row} first={i === 0} owed={row.kind === 'contractor' ? invoices : []} />)
        )}
      </Card>
      {totals.outstanding > 0 && (
        <Text style={styles.footnote}>
          {formatMoney(totals.outstanding)} still to pay{totals.overdue > 0 ? `, ${formatMoney(totals.overdue)} of it overdue` : ''}.
        </Text>
      )}
    </OwnerScreen>
  );
}

function ContractorRow({ row, first, owed }: { row: Row; first: boolean; owed: ReturnType<typeof useContractorInvoices> }) {
  const cover = useCover();
  const isInvite = row.kind === 'invite';
  const warning = row.kind === 'contractor' ? coverWarning(cover.filter((i) => i.employeeId === row.id)) : null;
  const outstanding = row.kind === 'contractor' ? invoiceTotalsByStatus(owed.filter((i) => i.employeeId === row.id)) : null;

  function open() {
    if (row.kind === 'contractor') router.push({ pathname: '/bookings/contractors/[id]', params: { id: row.id } } as Href);
    else router.push({ pathname: '/bookings/employees/add', params: { id: row.id } } as Href);
  }

  const businessName = row.kind === 'contractor' ? row.employee.businessName : '';
  const abn = row.kind === 'contractor' && row.employee.abn ? `ABN ${formatAbn(row.employee.abn)}` : '';

  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={[row.name, businessName, isInvite ? 'invited' : row.status, warning ? `licence or insurance ${warning.label.toLowerCase()}` : ''].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.pressed]}>
      <Avatar name={row.name} photoUrl={row.kind === 'contractor' ? row.employee.photoUrl : null} />
      <View style={styles.rowText}>
        <View style={styles.nameLine}>
          <Text style={styles.name} numberOfLines={1}>
            {row.name}
          </Text>
          {row.status !== 'active' && <StatusBadge status={row.status} />}
          {warning && <Badge label={warning.label} tone={warning.tone === 'expired' ? 'danger' : 'warning'} />}
        </View>
        <Text style={styles.meta} numberOfLines={1}>
          {[businessName || (isInvite ? 'Not signed up yet' : 'No business name'), abn].filter(Boolean).join(' · ')}
        </Text>
        {outstanding && outstanding.outstanding > 0 ? (
          <Text style={[styles.meta, outstanding.overdue > 0 && styles.overdue]}>
            {formatMoney(outstanding.outstanding)} to pay{outstanding.overdue > 0 ? ' (overdue)' : ''}
          </Text>
        ) : null}
      </View>
      {row.kind === 'invite' ? (
        <Pressable
          onPress={() => sendInvite(row.invite)}
          accessibilityRole="button"
          accessibilityLabel={`Send invite to ${row.name}`}
          hitSlop={6}
          style={({ pressed }) => [styles.inviteButton, pressed && styles.pressed]}>
          <Icon name={{ ios: 'paperplane.fill', android: 'send', web: 'send' }} color={C.accent} size={14} />
          <Text style={styles.inviteText}>Invite</Text>
        </Pressable>
      ) : (
        <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  pressed: {
    opacity: 0.7,
  },
  subtitle: {
    color: C.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    marginTop: -Spacing.two,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 46,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.inputBorder,
    backgroundColor: C.surface,
  },
  searchInput: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    paddingVertical: Spacing.three - 4,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  name: {
    flexShrink: 1,
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  meta: {
    color: C.textSecondary,
    fontSize: 13,
  },
  overdue: {
    color: C.danger,
    fontWeight: '600',
  },
  footnote: {
    color: C.textSecondary,
    fontSize: 13,
  },
  inviteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: Spacing.two + 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.accent,
  },
  inviteText: {
    color: C.accent,
    fontSize: 13,
    fontWeight: '700',
  },
});
