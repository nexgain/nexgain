import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { searchClients } from '@/data/clients';

export type PersonRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** e.g. "$420.00" */
  amount: string;
  /** e.g. "Last order 3 Dec" */
  when: string;
  /** e.g. "Unsubscribed" / "Offers: yes" */
  tag?: string | null;
};

const CHEVRON = { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' } as const;

/**
 * A searchable list of customers / clients (name, email, phone, an amount and a
 * date), shared by Retail and Bookings Customers. Search matches name, email or phone.
 */
export function PeopleList({
  rows,
  loading,
  empty,
  onOpen,
  header,
}: {
  rows: PersonRow[];
  loading: boolean;
  empty: string;
  onOpen: (id: string) => void;
  header?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const shown = searchClients(rows, query);
  return (
    <View style={styles.wrap}>
      <View style={styles.search}>
        <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} color={C.textSecondary} size={16} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name, email or phone"
          placeholderTextColor={C.textSecondary}
          style={styles.searchInput}
          accessibilityLabel="Search"
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>
      {header}
      {loading ? (
        <ActivityIndicator color={C.accent} />
      ) : shown.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.muted}>{query ? 'Nobody matches that search.' : empty}</Text>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.count}>
            {shown.length} {shown.length === 1 ? 'person' : 'people'}
          </Text>
          {shown.map((r, i) => (
            <Pressable
              key={r.id}
              onPress={() => onOpen(r.id)}
              accessibilityRole="button"
              accessibilityLabel={`${r.name || r.email || r.phone}, ${r.when}`}
              style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>
                    {r.name || r.email || r.phone || 'No name'}
                  </Text>
                  {r.tag ? <Text style={styles.tag}>{r.tag}</Text> : null}
                </View>
                {r.email ? <Text style={styles.muted} numberOfLines={1}>{r.email}</Text> : null}
                {r.phone ? <Text style={styles.muted}>{r.phone}</Text> : null}
              </View>
              <View style={styles.right}>
                <Text style={styles.amount}>{r.amount}</Text>
                <Text style={styles.muted}>{r.when}</Text>
              </View>
              <Icon name={CHEVRON} color={C.textSecondary} size={12} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.three },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    minHeight: 48,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 16, paddingVertical: Spacing.two },
  card: { backgroundColor: C.surface, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  count: { color: C.textSecondary, fontSize: 13, fontWeight: '600', paddingVertical: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  pressed: { opacity: 0.6 },
  flex: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexWrap: 'wrap' },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  tag: { color: C.textSecondary, fontSize: 12, fontWeight: '600', borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.text, fontSize: 16, fontWeight: '600' },
});
