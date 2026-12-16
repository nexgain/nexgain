// NexGain E-commerce: small building blocks for its screens (hero card, tiles,
// period pills, dashboard cards, quick actions, status tags), in NexGain's
// usual white-card look (the owner kit's colours and spacing).
import { Children, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { ORDER_STATUS_LABEL, type OrderStatus } from '../data/ecommerce';

const i = (ios: string, android: string) => ({ ios, android, web: android }) as IconName;

export const EcIcons = {
  home: i('house.fill', 'home'),
  orders: i('shippingbox.fill', 'local_shipping'),
  products: i('tag.fill', 'sell'),
  plus: i('plus', 'add'),
  box: i('shippingbox', 'inventory_2'),
  truck: i('truck.box.fill', 'local_shipping'),
  warning: i('exclamationmark.triangle.fill', 'warning'),
  stock: i('cube.box.fill', 'inventory'),
  chat: i('bubble.left.and.bubble.right.fill', 'forum'),
  ads: i('megaphone.fill', 'campaign'),
  sparkles: i('sparkles', 'auto_awesome'),
  discount: i('percent', 'percent'),
  cart: i('cart.fill', 'shopping_cart'),
  purchase: i('doc.text.fill', 'receipt_long'),
  search: i('magnifyingglass', 'search'),
  chevron: i('chevron.right', 'chevron_right'),
  link: i('link', 'link'),
} as const;

/** The big blue card at the top of Home. */
export function Hero({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.hero} accessible accessibilityLabel={`${label}: ${value}${sub ? `. ${sub}` : ''}`}>
      <Text style={styles.heroLabel}>{label}</Text>
      <Text style={styles.heroValue}>{value}</Text>
      {sub ? <Text style={styles.heroSub}>{sub}</Text> : null}
    </View>
  );
}

/** A small number tile (e.g. "Orders 12"). */
export function Tile({ label, value, sub, warn, onPress }: { label: string; value: string; sub?: string; warn?: boolean; onPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, warn && styles.warn]}>{value}</Text>
      {sub ? <Text style={styles.tileSub}>{sub}</Text> : null}
    </Pressable>
  );
}

/** Tiles in a grid: 2 or 3 to a row. */
export function Tiles({ children, columns }: { children: ReactNode; columns: 2 | 3 }) {
  const basis = columns === 3 ? '30%' : '45%';
  return (
    <View style={styles.tiles}>
      {Children.toArray(children).map((child, n) => (
        <View key={n} style={{ flexGrow: 1, flexBasis: basis, minWidth: 100 }}>
          {child}
        </View>
      ))}
    </View>
  );
}

/** Filter / period pills (one row, scrolls sideways when there are many). */
export function Pills<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} onPress={() => onChange(o.id)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.pill, on && styles.pillOn]}>
            <Text style={[styles.pillText, on && styles.pillTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A dashboard card: icon, title, a short line, and a count badge on the right. */
export function InfoCard({
  icon,
  title,
  detail,
  count,
  tone = 'accent',
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  count?: number;
  tone?: 'accent' | 'warning' | 'danger' | 'muted';
  onPress?: () => void;
}) {
  const [bg, fg] =
    tone === 'danger' ? [C.dangerSoft, C.danger] : tone === 'warning' ? [C.warningSoft, C.warning] : tone === 'muted' ? [C.neutralSoft, C.neutral] : [C.accentSoft, C.accent];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${title}${count != null ? `: ${count}` : ''}. ${detail}`}
      style={({ pressed }) => [styles.info, pressed && styles.pressed]}>
      <View style={[styles.infoIcon, { backgroundColor: bg }]}>
        <Icon name={icon} color={fg} size={18} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.muted}>{detail}</Text>
      </View>
      {count != null && count > 0 ? (
        <View style={[styles.badge, { backgroundColor: fg }]}>
          <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
      {onPress ? <Icon name={EcIcons.chevron} color={C.textSecondary} size={14} /> : null}
    </Pressable>
  );
}

/** A round quick-action button with a label under it. */
export function QuickAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.quick, pressed && styles.pressed]}>
      <View style={styles.quickIcon}>
        <Icon name={icon} color={C.accent} size={20} />
      </View>
      <Text style={styles.quickLabel}>{label}</Text>
    </Pressable>
  );
}

const STATUS_COLORS: Record<OrderStatus, [string, string]> = {
  unfulfilled: [C.warningSoft, C.warning],
  packing: [C.accentSoft, C.accent],
  packed: [C.accentSoft, C.accent],
  shipped: [C.successSoft, C.success],
  delivered: [C.successSoft, C.success],
  returned: [C.warningSoft, C.warning],
  on_hold: [C.neutralSoft, C.neutral],
  cancelled: [C.neutralSoft, C.neutral],
};

export function StatusTag({ status, late, label }: { status: OrderStatus; late?: boolean; label?: string }) {
  const [bg, fg] = late ? [C.dangerSoft, C.danger] : label === 'Unpaid' || label === 'Refunded' ? [C.neutralSoft, C.neutral] : STATUS_COLORS[status];
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={[styles.tagText, { color: fg }]}>{late ? 'Late' : (label ?? ORDER_STATUS_LABEL[status])}</Text>
    </View>
  );
}

export const ecStyles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  body: { color: C.text, fontSize: 14, lineHeight: 20 },
  section: { color: C.text, fontSize: 16, fontWeight: '700', marginTop: Spacing.one },
  warn: { color: C.warning },
  danger: { color: C.danger },
  pressed: { opacity: 0.7 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  listCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three },
  addButton: { minHeight: 40, paddingHorizontal: Spacing.three - 2, borderRadius: Radius.pill, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  addText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44, paddingHorizontal: Spacing.three - 2, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.medium },
  searchInput: { flex: 1, fontSize: 15, color: C.text, minHeight: 42 },
  more: { minHeight: 44, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  moreText: { color: C.accent, fontSize: 15, fontWeight: '700' },
});

const styles = StyleSheet.create({
  ...ecStyles,
  hero: { backgroundColor: C.accent, borderRadius: Radius.large, padding: Spacing.three + 2, gap: 2 },
  heroLabel: { color: C.onAccent, opacity: 0.85, fontSize: 13 },
  heroValue: { color: C.onAccent, fontSize: 30, fontWeight: '800' },
  heroSub: { color: C.onAccent, opacity: 0.85, fontSize: 13, marginTop: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two + 2 },
  tile: { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 2 },
  tileLabel: { color: C.textSecondary, fontSize: 12 },
  tileValue: { color: C.text, fontSize: 22, fontWeight: '800', marginTop: 4 },
  tileSub: { color: C.textSecondary, fontSize: 11, marginTop: 2 },
  pills: { gap: Spacing.two, paddingVertical: 2 },
  pill: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  pillOn: { backgroundColor: C.text, borderColor: C.text },
  pillText: { color: C.text, fontSize: 13, fontWeight: '600' },
  pillTextOn: { color: C.surface },
  info: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 2, minHeight: 64 },
  infoIcon: { width: 38, height: 38, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center' },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: C.onAccent, fontSize: 12, fontWeight: '800' },
  quick: { flex: 1, alignItems: 'center', gap: 6, minHeight: 72 },
  quickIcon: { width: 48, height: 48, borderRadius: Radius.medium, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { color: C.text, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, alignSelf: 'flex-start' },
  tagText: { fontSize: 11, fontWeight: '700' },
});
