// NexGain Delivery & Logistics: small building blocks for its screens (hero
// card, tiles, filter pills, parcel status tags, progress bar, list rows,
// option buttons, a percentage slider), in NexGain's usual white-card look.
import { Children, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

import { DateField } from '@/components/owner/form';
import { Icon, type IconName } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { dayKey, fromDayKey } from '../data/numbers';
import { PARCEL_STATUS_LABEL, type ParcelStatus } from '../data/types';

export const DlIcons = {
  truck: { ios: 'truck.box.fill', android: 'local_shipping', web: 'local_shipping' },
  box: { ios: 'shippingbox.fill', android: 'package_2', web: 'package_2' },
  scan: { ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' },
  fuel: { ios: 'fuelpump.fill', android: 'local_gas_station', web: 'local_gas_station' },
  toll: { ios: 'road.lanes', android: 'toll', web: 'toll' },
  money: { ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' },
  clock: { ios: 'clock.fill', android: 'schedule', web: 'schedule' },
  sparkles: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  person: { ios: 'person.fill', android: 'person', web: 'person' },
  people: { ios: 'person.2.fill', android: 'group', web: 'group' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  pin: { ios: 'mappin.and.ellipse', android: 'location_on', web: 'location_on' },
  map: { ios: 'map.fill', android: 'map', web: 'map' },
  route: { ios: 'point.topleft.down.to.point.bottomright.curvepath.fill', android: 'route', web: 'route' },
  check: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' },
  cross: { ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' },
  warn: { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' },
  bell: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
  calendar: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  doc: { ios: 'doc.text.fill', android: 'description', web: 'description' },
  camera: { ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' },
  phone: { ios: 'phone.fill', android: 'call', web: 'call' },
  sms: { ios: 'message.fill', android: 'sms', web: 'sms' },
  nav: { ios: 'location.north.line.fill', android: 'navigation', web: 'navigation' },
  pause: { ios: 'pause.circle.fill', android: 'pause_circle', web: 'pause_circle' },
  play: { ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' },
  chart: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' },
  wrench: { ios: 'wrench.and.screwdriver.fill', android: 'build', web: 'build' },
  upload: { ios: 'square.and.arrow.down.fill', android: 'upload_file', web: 'upload_file' },
  gear: { ios: 'gearshape.fill', android: 'settings', web: 'settings' },
  shield: { ios: 'exclamationmark.shield.fill', android: 'report', web: 'report' },
  chevron: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
} as const satisfies Record<string, IconName>;

const STATUS_COLORS: Record<ParcelStatus, [string, string]> = {
  expected: [C.neutralSoft, C.neutral],
  arrived: [C.accentSoft, C.accent],
  loaded: [C.accentSoft, C.accent],
  out: [C.warningSoft, C.warning],
  delivered: [C.successSoft, C.success],
  failed: [C.dangerSoft, C.danger],
  returned: [C.neutralSoft, C.neutral],
};

export function StatusTag({ status, label }: { status: ParcelStatus; label?: string }) {
  const [bg, fg] = STATUS_COLORS[status];
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={[styles.tagText, { color: fg }]}>{label ?? PARCEL_STATUS_LABEL[status]}</Text>
    </View>
  );
}

/** A small coloured tag with any text. */
export function Tag({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }) {
  const [bg, fg] =
    tone === 'info' ? [C.accentSoft, C.accent] : tone === 'success' ? [C.successSoft, C.success] : tone === 'warning' ? [C.warningSoft, C.warning] : tone === 'danger' ? [C.dangerSoft, C.danger] : [C.neutralSoft, C.neutral];
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={[styles.tagText, { color: fg }]}>{text}</Text>
    </View>
  );
}

/** The big blue card at the top of a screen. */
export function Hero({ label, value, sub, children }: { label: string; value: string; sub?: string; children?: ReactNode }) {
  return (
    <View style={styles.hero} accessible={!children} accessibilityLabel={`${label}: ${value}${sub ? `. ${sub}` : ''}`}>
      <Text style={styles.heroLabel}>{label}</Text>
      <Text style={styles.heroValue}>{value}</Text>
      {sub ? <Text style={styles.heroSub}>{sub}</Text> : null}
      {children}
    </View>
  );
}

/** A thin progress bar (0–100). */
export function Progress({ value, color = C.success, track = C.neutralSoft }: { value: number; color?: string; track?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <View style={[styles.progress, { backgroundColor: track }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: v }}>
      <View style={[styles.progressFill, { width: `${v}%`, backgroundColor: color }]} />
    </View>
  );
}

/** A small number tile (e.g. "Failed 3"). */
export function Tile({ label, value, tone, onPress, sub }: { label: string; value: string; tone?: 'warn' | 'danger' | 'ok'; onPress?: () => void; sub?: string }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${label}: ${value}`} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, tone === 'warn' && styles.warn, tone === 'danger' && styles.danger, tone === 'ok' && styles.ok]}>{value}</Text>
      {sub ? <Text style={styles.small}>{sub}</Text> : null}
    </Pressable>
  );
}

/** Tiles in a grid: 2, 3 or 4 to a row. */
export function Tiles({ children, columns }: { children: ReactNode; columns: 2 | 3 | 4 }) {
  const basis = columns === 3 ? '30%' : columns === 4 ? '22%' : '45%';
  return (
    <View style={styles.tiles}>
      {Children.toArray(children).map((child, i) => (
        <View key={i} style={{ flexGrow: 1, flexBasis: basis, minWidth: columns === 4 ? 140 : 100 }}>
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

/** Two to four side-by-side choices (e.g. "The business" / "The driver"). */
export function Choice<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <View style={styles.choice} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} onPress={() => onChange(o.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.choiceItem, on && styles.choiceOn, pressed && styles.pressed]}>
            <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A round quick-action button with a label under it. */
export function QuickAction({ icon, label, onPress, badge }: { icon: IconName; label: string; onPress: () => void; badge?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.quick, pressed && styles.pressed]}>
      <View style={styles.quickIcon}>
        <Icon name={icon} color={C.accent} size={20} />
        {badge ? (
          <View style={styles.quickBadge}>
            <Text style={styles.quickBadgeText}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.quickLabel}>{label}</Text>
    </Pressable>
  );
}

/** One row in a list card: icon, title, detail, something on the right; tappable. */
export function ListRow({ icon, title, detail, right, onPress, first, tone }: { icon?: IconName; title: string; detail?: string; right?: ReactNode; onPress?: () => void; first?: boolean; tone?: 'danger' | 'warn' }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.pressed]}>
      {icon ? (
        <View style={[styles.rowIcon, tone === 'danger' && { backgroundColor: C.dangerSoft }, tone === 'warn' && { backgroundColor: C.warningSoft }]}>
          <Icon name={icon} color={tone === 'danger' ? C.danger : tone === 'warn' ? C.warning : C.accent} size={16} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        {detail ? (
          <Text style={styles.muted} numberOfLines={3}>
            {detail}
          </Text>
        ) : null}
      </View>
      {right}
      {onPress && !right ? <Icon name={DlIcons.chevron} color={C.textMuted} size={14} /> : null}
    </Pressable>
  );
}

/** Shown on every owner screen while sample data is showing. */
export function SampleBanner({ onSettings }: { onSettings?: () => void }) {
  return (
    <View style={styles.sample} accessibilityRole="summary">
      <Icon name={DlIcons.sparkles} color={C.warning} size={16} />
      <Text style={[styles.body, styles.flex]}>
        Sample data. Add your first van, driver or parcel and this goes away.
        {onSettings ? (
          <Text onPress={onSettings} style={styles.link}>
            {' '}
            Hide it
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

/** A 0–100 slider (tap or drag along the bar) with − / + buttons for 1% steps. */
export function PercentSlider({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [width, setWidth] = useState(0);
  const set = (x: number) => width > 0 && onChange(Math.max(0, Math.min(100, Math.round((x / width) * 100))));
  const fromEvent = (e: GestureResponderEvent) => set(e.nativeEvent.locationX);
  return (
    <View style={styles.sliderRow}>
      <Pressable onPress={() => onChange(Math.max(0, value - 1))} accessibilityRole="button" accessibilityLabel={`${label} down 1%`} style={styles.step}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <View
        style={styles.sliderTrack}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={fromEvent}
        onResponderMove={fromEvent}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: value, text: `${value}%` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => onChange(Math.max(0, Math.min(100, value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))}>
        <View style={styles.sliderBar}>
          <View style={[styles.sliderFill, { width: `${value}%` }]} />
        </View>
        <View style={[styles.sliderThumb, { left: `${value}%` }]} pointerEvents="none" />
      </View>
      <Pressable onPress={() => onChange(Math.min(100, value + 1))} accessibilityRole="button" accessibilityLabel={`${label} up 1%`} style={styles.step}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

/** A section heading inside a screen. */
export function Section({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.section}>{title}</Text>
      {right}
    </View>
  );
}

/** Small round "+ Add" button for a page header. */
export function AddButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
      <Icon name={DlIcons.plus} color={C.onAccent} size={14} />
      <Text style={styles.addText}>{label}</Text>
    </Pressable>
  );
}

/** A red or green message line. */
export function Message({ text, tone = 'error' }: { text: string | null; tone?: 'error' | 'ok' | 'info' }) {
  if (!text) return null;
  return (
    <View style={[styles.message, tone === 'ok' ? styles.messageOk : tone === 'info' ? styles.messageInfo : styles.messageError]} accessibilityRole="alert">
      <Text style={[styles.body, tone === 'error' && { color: C.danger }, tone === 'ok' && { color: C.success }]}>{text}</Text>
    </View>
  );
}

export const dlStyles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  body: { color: C.text, fontSize: 14, lineHeight: 20 },
  big: { color: C.text, fontSize: 22, fontWeight: '800' },
  warn: { color: C.warning },
  danger: { color: C.danger },
  ok: { color: C.success },
  link: { color: C.accent, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  listCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three },
  buttons: { flexDirection: 'row', gap: Spacing.two },
});

const styles = StyleSheet.create({
  ...dlStyles,
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, alignSelf: 'flex-start' },
  tagText: { fontSize: 11, fontWeight: '700' },
  hero: { backgroundColor: C.accent, borderRadius: Radius.large, padding: Spacing.three + 2, gap: 4 },
  heroLabel: { color: C.onAccent, opacity: 0.85, fontSize: 13 },
  heroValue: { color: C.onAccent, fontSize: 30, fontWeight: '800' },
  heroSub: { color: C.onAccent, opacity: 0.9, fontSize: 13 },
  progress: { height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two + 2 },
  tile: { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 2, gap: 2 },
  tileLabel: { color: C.textSecondary, fontSize: 12 },
  tileValue: { color: C.text, fontSize: 22, fontWeight: '800', marginTop: 2 },
  pills: { gap: Spacing.two, paddingVertical: 2 },
  pill: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  pillOn: { backgroundColor: C.text, borderColor: C.text },
  pillText: { color: C.text, fontSize: 13, fontWeight: '600' },
  pillTextOn: { color: C.surface },
  choice: { flexDirection: 'row', gap: Spacing.two },
  choiceItem: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.medium, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.surface, paddingHorizontal: 6 },
  choiceOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  choiceText: { color: C.text, fontSize: 14, fontWeight: '500', textAlign: 'center' },
  choiceTextOn: { color: C.accent, fontWeight: '700' },
  quick: { flex: 1, alignItems: 'center', gap: 6, minHeight: 72 },
  quickIcon: { width: 48, height: 48, borderRadius: Radius.medium, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { color: C.text, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  quickBadge: { position: 'absolute', top: -4, right: -6, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  quickBadgeText: { color: C.onAccent, fontSize: 10, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4, minHeight: 52 },
  rowIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  sample: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start', padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.warningBorder, backgroundColor: C.warningSoft },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  sliderTrack: { flex: 1, height: 44, justifyContent: 'center' },
  sliderBar: { height: 8, borderRadius: 4, backgroundColor: C.neutralSoft, overflow: 'hidden' },
  sliderFill: { height: 8, backgroundColor: C.accent },
  sliderThumb: { position: 'absolute', width: 24, height: 24, marginLeft: -12, borderRadius: 12, backgroundColor: C.surface, borderWidth: 3, borderColor: C.accent },
  step: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  stepText: { color: C.text, fontSize: 20, fontWeight: '700' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.one },
  section: { color: C.text, fontSize: 16, fontWeight: '700' },
  addButton: { minHeight: 40, paddingHorizontal: Spacing.three - 2, borderRadius: Radius.pill, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  addText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  message: { padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1 },
  messageError: { borderColor: C.dangerBorder, backgroundColor: C.dangerSoft },
  messageOk: { borderColor: C.successBorder, backgroundColor: C.successSoft },
  messageInfo: { borderColor: C.infoBorder, backgroundColor: C.accentSoft },
});

/** A date that can be left empty (e.g. "Licence expiry"): "Add" sets it, "Clear" removes it. */
export function OptionalDate({ label, value, onChange }: { label: string; value: string | null; onChange: (key: string | null) => void }) {
  if (!value) {
    return (
      <Pressable onPress={() => onChange(dayKey(new Date()))} accessibilityRole="button" accessibilityLabel={`Add ${label}`} style={({ pressed }) => [extra.add, pressed && styles.pressed]}>
        <Text style={extra.addText}>+ Add {label.toLowerCase()}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <DateField label={label} value={fromDayKey(value)} onChange={(d) => onChange(dayKey(d))} />
      </View>
      <Pressable onPress={() => onChange(null)} accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={8}>
        <Text style={extra.clear}>Clear</Text>
      </Pressable>
    </View>
  );
}

const extra = StyleSheet.create({
  add: { minHeight: 44, justifyContent: 'center' },
  addText: { color: C.accent, fontSize: 15, fontWeight: '600' },
  clear: { color: C.textSecondary, fontSize: 14, fontWeight: '600' },
});
