// NexGain Real Estate: small building blocks for its screens (hero card, tiles,
// stage tags, listing cards, filter pills, schedule rows), in NexGain's usual
// white-card look (the owner kit's colours and spacing).
import { Children, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { bedsLine, noteLine, priceLine } from '../data/numbers';
import { STAGE_LABEL, type Listing, type Stage } from '../data/realestate';

export const ReIcons = {
  house: { ios: 'house.fill', android: 'home', web: 'home' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  phone: { ios: 'phone.fill', android: 'call', web: 'call' },
  mail: { ios: 'envelope.fill', android: 'mail', web: 'mail' },
  search: { ios: 'magnifyingglass', android: 'search', web: 'search' },
  calendar: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  key: { ios: 'key.fill', android: 'key', web: 'key' },
  money: { ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' },
  sparkles: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  check: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' },
  person: { ios: 'person.fill', android: 'person', web: 'person' },
} as const satisfies Record<string, IconName>;

const STAGE_COLORS: Record<Stage, [string, string]> = {
  appraisal: [C.neutralSoft, C.neutral],
  listed: [C.accentSoft, C.accent],
  under_offer: [C.warningSoft, C.warning],
  settling: [C.successSoft, C.success],
  settled: [C.successSoft, C.success],
  for_lease: [C.accentSoft, C.accent],
  leased: [C.successSoft, C.success],
  withdrawn: [C.neutralSoft, C.neutral],
};

export function StageTag({ stage }: { stage: Stage }) {
  const [bg, fg] = STAGE_COLORS[stage];
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={[styles.tagText, { color: fg }]}>{STAGE_LABEL[stage]}</Text>
    </View>
  );
}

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

/** A small number tile (e.g. "Active listings 18"). */
export function Tile({ label, value, warn, onPress }: { label: string; value: string; warn?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${label}: ${value}`} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, warn && styles.warn]}>{value}</Text>
    </Pressable>
  );
}

/** Tiles in a grid: 2 or 3 to a row (on wider screens 4 fit in a row). */
export function Tiles({ children, columns }: { children: ReactNode; columns: 2 | 3 | 4 }) {
  const basis = columns === 3 ? '30%' : columns === 4 ? '22%' : '45%';
  return (
    <View style={styles.tiles}>
      {Children.toArray(children).map((child, i) => (
        <View key={i} style={{ flexGrow: 1, flexBasis: basis, minWidth: columns === 4 ? 150 : 100 }}>
          {child}
        </View>
      ))}
    </View>
  );
}

/** Filter pills (one row, scrolls sideways when there are many). */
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

/** One listing: photo placeholder, address, suburb, beds/baths, price, stage, vendor (solo) or agent (agency) and a short note. */
export function ListingCard({ listing: l, who, onPress }: { listing: Listing; who: string; onPress: () => void }) {
  const beds = bedsLine(l);
  const note = noteLine(l);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${l.address}, ${STAGE_LABEL[l.stage]}`} style={({ pressed }) => [styles.listing, pressed && styles.pressed]}>
      <View style={styles.photo}>
        {l.photos[0]?.uri ? (
          <Image source={{ uri: l.photos[0].uri }} style={styles.photoImage} contentFit="cover" accessibilityIgnoresInvertColors />
        ) : (
          <Icon name={ReIcons.house} color={C.textMuted} size={26} />
        )}
      </View>
      <View style={styles.flex}>
        <View style={styles.row}>
          <Text style={[styles.address, styles.flex]} numberOfLines={1}>
            {l.address}
          </Text>
          <StageTag stage={l.stage} />
        </View>
        <Text style={styles.muted} numberOfLines={1}>
          {[l.suburb, beds].filter(Boolean).join(' · ') || l.propertyType}
        </Text>
        <Text style={styles.price}>{priceLine(l)}</Text>
        <Text style={styles.small} numberOfLines={1}>
          {[who, note].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

/** A schedule row: time, what, where. */
export function ScheduleRow({ time, title, detail, first, onPress }: { time: string; title: string; detail: string; first: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.schedule, !first && styles.divider, pressed && styles.pressed]}>
      <Text style={styles.time}>{time}</Text>
      <View style={styles.flex}>
        <Text style={styles.title}>{title}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

/** The AI insights card on Home. */
export function InsightsCard({ items, title = 'AI insights' }: { items: { id: string; text: string }[]; title?: string }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.insights}>
      <View style={styles.row}>
        <Icon name={ReIcons.sparkles} color={C.accent} size={18} />
        <Text style={styles.title}>{title}</Text>
      </View>
      {items.map((i, n) => (
        <View key={i.id} style={n > 0 ? styles.insightDivider : undefined}>
          <Text style={styles.body}>{i.text}</Text>
        </View>
      ))}
    </View>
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

export const reStyles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  body: { color: C.text, fontSize: 14, lineHeight: 20 },
  section: { color: C.text, fontSize: 16, fontWeight: '700', marginTop: Spacing.one },
  warn: { color: C.warning },
  danger: { color: C.danger },
  ok: { color: C.success },
  pressed: { opacity: 0.7 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  listCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three },
  addButton: { minHeight: 40, paddingHorizontal: Spacing.three - 2, borderRadius: Radius.pill, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  addText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44, paddingHorizontal: Spacing.three - 2, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.medium },
  searchInput: { flex: 1, fontSize: 15, color: C.text, minHeight: 42 },
  circle: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.border, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
});

const styles = StyleSheet.create({
  ...reStyles,
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, alignSelf: 'flex-start' },
  tagText: { fontSize: 11, fontWeight: '700' },
  hero: { backgroundColor: C.accent, borderRadius: Radius.large, padding: Spacing.three + 2, gap: 2 },
  heroLabel: { color: C.onAccent, opacity: 0.85, fontSize: 13 },
  heroValue: { color: C.onAccent, fontSize: 30, fontWeight: '800' },
  heroSub: { color: C.onAccent, opacity: 0.85, fontSize: 13, marginTop: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two + 2 },
  tile: { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 2 },
  tileLabel: { color: C.textSecondary, fontSize: 12 },
  tileValue: { color: C.text, fontSize: 22, fontWeight: '800', marginTop: 4 },
  pills: { gap: Spacing.two, paddingVertical: 2 },
  pill: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  pillOn: { backgroundColor: C.text, borderColor: C.text },
  pillText: { color: C.text, fontSize: 13, fontWeight: '600' },
  pillTextOn: { color: C.surface },
  listing: { flexDirection: 'row', gap: Spacing.three - 4, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 4 },
  photo: { width: 76, height: 76, borderRadius: Radius.medium, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photoImage: { width: 76, height: 76 },
  address: { color: C.text, fontSize: 15, fontWeight: '700' },
  price: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: 2 },
  schedule: { flexDirection: 'row', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4 },
  time: { width: 64, color: C.accent, fontSize: 14, fontWeight: '700' },
  insights: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  insightDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, paddingTop: Spacing.two },
  quick: { flex: 1, alignItems: 'center', gap: 6, minHeight: 72 },
  quickIcon: { width: 48, height: 48, borderRadius: Radius.medium, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { color: C.text, fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
