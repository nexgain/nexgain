// Leave & Pay Rates (owner, opened from Payroll > Payroll Settings): annual
// leave, sick & carer's leave, weekend and public holiday rates, and the
// public holiday list. The same screen in all five systems.
//
// Australian businesses start with the usual defaults filled in; anywhere else
// starts blank. NOTHING applies to pay until the owner taps Save the first time.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DateField, FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { AU_STATES, STATE_NAMES, holidayList, stateHolidays, type AuState, type PublicHoliday } from '@/data/leave/public-holidays';
import { annualRateFor, sickRateFor, type LeaveSettings, type PenaltyRates } from '@/data/leave/rules';
import { saveLeaveSettings, useLeaveSettings, useLeaveSettingsLoaded } from '@/data/leave/store';
import { systemLink } from '@/components/leave/links';

/** "" -> null; a number otherwise (NaN when it isn't one). */
const numOrNull = (t: string) => (t.trim() === '' ? null : Number(t.replace(/[%,\s]/g, '')));
const show = (n: number | null) => (n === null ? '' : String(n));
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const prettyDate = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};

type RateText = { saturday: string; sunday: string; publicHoliday: string };
const ratesText = (r: PenaltyRates): RateText => ({ saturday: show(r.saturday), sunday: show(r.sunday), publicHoliday: show(r.publicHoliday) });

export function LeaveSettingsScreen() {
  // The form starts from the saved settings, so it's drawn again once they've loaded.
  const loaded = useLeaveSettingsLoaded();
  return <LeaveSettingsForm key={loaded ? 'loaded' : 'loading'} />;
}

function LeaveSettingsForm() {
  const business = useBusiness();
  const saved = useLeaveSettings();
  const australian = !business?.country || business.country === 'AU';

  const [state, setState] = useState<AuState | null>(saved.state);
  const [weeks, setWeeks] = useState(show(saved.annualWeeks));
  const [ownRate, setOwnRate] = useState(show(saved.annualRate));
  const [loadingOn, setLoadingOn] = useState(saved.loadingOn);
  const [loading, setLoading] = useState(show(saved.loadingPercent || (australian ? 17.5 : null)));
  const [negative, setNegative] = useState(saved.allowNegative);
  const [sickDays, setSickDays] = useState(show(saved.sickDays));
  const [permanent, setPermanent] = useState<RateText>(ratesText(saved.permanent));
  const [casual, setCasual] = useState<RateText>(ratesText(saved.casual));
  const [salary, setSalary] = useState(saved.penaltiesForSalary);
  const [custom, setCustom] = useState<PublicHoliday[]>(saved.customHolidays);
  const [removed, setRemoved] = useState<string[]>(saved.removedHolidays);
  const [newDate, setNewDate] = useState(new Date());
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const now = new Date();
  const list = holidayList(state, custom, removed, now).filter((h) => h.date >= `${now.getFullYear()}-01-01` && h.date <= `${now.getFullYear() + 1}-12-31`);
  const builtIn = state ? [...stateHolidays(state, now.getFullYear()), ...stateHolidays(state, now.getFullYear() + 1)] : [];
  const removedShown = builtIn.filter((h) => removed.includes(h.date));

  function draft(): LeaveSettings | string {
    const w = numOrNull(weeks);
    const r = numOrNull(ownRate);
    const l = numOrNull(loading);
    const s = numOrNull(sickDays);
    const rate = (t: string, label: string) => {
      const v = numOrNull(t);
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1000)) throw new Error(`Check the ${label} rate (a % like 150).`);
      return v;
    };
    if (w !== null && (!Number.isFinite(w) || w < 0 || w > 52)) return 'Check the weeks of annual leave (e.g. 4).';
    if (r !== null && (!Number.isFinite(r) || r < 0 || r > 1)) return 'Your own accrual rate is hours of leave per hour worked, e.g. 0.0769231.';
    if (loadingOn && (l === null || !Number.isFinite(l) || l < 0 || l > 100)) return 'Check the annual leave loading % (e.g. 17.5).';
    if (s !== null && (!Number.isFinite(s) || s < 0 || s > 60)) return 'Check the sick & carer’s leave days (e.g. 10).';
    try {
      return {
        enabled: true,
        state: australian ? state : null,
        annualWeeks: w,
        annualRate: r,
        sickDays: s,
        loadingOn,
        loadingPercent: l ?? 0,
        allowNegative: negative,
        permanent: { saturday: rate(permanent.saturday, 'permanent Saturday'), sunday: rate(permanent.sunday, 'permanent Sunday'), publicHoliday: rate(permanent.publicHoliday, 'permanent public holiday') },
        casual: { saturday: rate(casual.saturday, 'casual Saturday'), sunday: rate(casual.sunday, 'casual Sunday'), publicHoliday: rate(casual.publicHoliday, 'casual public holiday') },
        penaltiesForSalary: salary,
        customHolidays: custom,
        removedHolidays: removed,
      };
    } catch (e) {
      return e instanceof Error ? e.message : 'Check the rates.';
    }
  }

  const preview = draft();
  const previewAnnual = typeof preview === 'string' ? null : annualRateFor(preview);
  const previewSick = typeof preview === 'string' ? null : sickRateFor(preview);

  async function save() {
    setMessage(null);
    const d = draft();
    if (typeof d === 'string') return setMessage({ text: d, error: true });
    if (australian && !d.state) return setMessage({ text: 'Choose your state or territory, so the right public holidays are used.', error: true });
    setBusy(true);
    const problem = await saveLeaveSettings(d);
    setBusy(false);
    setMessage(problem ? { text: problem, error: true } : { text: 'Saved. Payroll uses these from now on.' });
  }

  function addHoliday() {
    const name = newName.trim();
    if (!name) return setMessage({ text: 'Type a name for the holiday, e.g. Show Day.', error: true });
    const date = dayKey(newDate);
    setCustom((all) => [...all.filter((h) => h.date !== date), { date, name: name.slice(0, 60) }]);
    setRemoved((all) => all.filter((d) => d !== date));
    setNewName('');
    setMessage(null);
  }

  function removeHoliday(h: PublicHoliday) {
    if (custom.some((c) => c.date === h.date)) setCustom((all) => all.filter((c) => c.date !== h.date));
    else setRemoved((all) => [...all, h.date]);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Leave & Pay Rates" subtitle="Annual and sick leave, and weekend and public holiday pay." onBack={() => goBack(systemLink('/payroll') as never)} />

      {!saved.enabled && (
        <View style={styles.banner} accessibilityRole="alert">
          <Text style={styles.bannerTitle}>Not switched on yet</Text>
          <Text style={styles.bannerText}>
            {australian
              ? 'These are the usual Australian amounts. Check them, choose your state, then tap Save. Until then, payroll works exactly as before.'
              : 'Fill in the amounts that apply to your business, then tap Save. Until then, payroll works exactly as before.'}
          </Text>
        </View>
      )}

      {australian ? (
        <Card title="Your state or territory" icon={OwnerIcons.calendar}>
          <Text style={styles.muted}>Used for your public holidays.</Text>
          <View style={styles.chips}>
            {AU_STATES.map((s) => (
              <Pressable
                key={s}
                onPress={() => setState(s)}
                accessibilityRole="radio"
                accessibilityState={{ selected: state === s }}
                accessibilityLabel={STATE_NAMES[s]}
                style={({ pressed }) => [styles.chip, state === s && styles.chipOn, pressed && styles.pressed]}>
                <Text style={[styles.chipText, state === s && styles.chipTextOn]}>{s}</Text>
              </Pressable>
            ))}
          </View>
        </Card>
      ) : null}

      <Card title="Annual leave" icon={OwnerIcons.calendar}>
        <FormField label="Weeks per year (full-time)">
          <TextField value={weeks} onChangeText={setWeeks} placeholder="e.g. 4" keyboardType="decimal-pad" accessibilityLabel="Weeks of annual leave per year" />
        </FormField>
        <FormField label="Or your own accrual rate (optional)">
          <TextField value={ownRate} onChangeText={setOwnRate} placeholder="Hours of leave per hour worked, e.g. 0.0769231" keyboardType="decimal-pad" accessibilityLabel="Own annual leave accrual rate" />
        </FormField>
        <Text style={styles.muted}>
          {previewAnnual === null || previewAnnual === 0
            ? 'No annual leave is built up.'
            : `${previewAnnual.toFixed(7)} hrs of leave per ordinary hour worked: ${Math.round(previewAnnual * 1976 * 10) / 10} hrs a year for full-time (38 hrs a week). Part-time staff build it up on the hours they work.`}
        </Text>
        <SwitchRow label="Annual leave loading" hint="Extra pay on annual leave (often 17.5%)." value={loadingOn} onChange={setLoadingOn} />
        {loadingOn && (
          <FormField label="Loading (%)">
            <TextField value={loading} onChangeText={setLoading} placeholder="17.5" keyboardType="decimal-pad" accessibilityLabel="Annual leave loading percent" />
          </FormField>
        )}
        <SwitchRow label="Allow leave balance to go negative" hint="Off: you can't record more leave than someone has." value={negative} onChange={setNegative} />
      </Card>

      <Card title="Sick & carer’s leave" icon={OwnerIcons.people}>
        <FormField label="Days per year (full-time)">
          <TextField value={sickDays} onChangeText={setSickDays} placeholder="e.g. 10" keyboardType="decimal-pad" accessibilityLabel="Sick and carer's leave days per year" />
        </FormField>
        <Text style={styles.muted}>
          {previewSick === null || previewSick === 0
            ? 'No sick & carer’s leave is built up.'
            : `${previewSick.toFixed(7)} hrs of leave per ordinary hour worked: ${Math.round(previewSick * 1976 * 10) / 10} hrs a year for full-time.`}
        </Text>
      </Card>

      <Card title="Weekend & public holiday rates" icon={OwnerIcons.percent}>
        <Text style={styles.muted}>A % of the person’s normal hourly rate. Leave a box empty to pay those hours normally.</Text>
        <View style={styles.rateHead}>
          <Text style={[styles.rateLabel, styles.flex]} />
          <Text style={styles.rateCol}>Permanent</Text>
          <Text style={styles.rateCol}>Casual</Text>
        </View>
        {(
          [
            ['saturday', 'Saturday'],
            ['sunday', 'Sunday'],
            ['publicHoliday', 'Public holiday'],
          ] as const
        ).map(([key, label]) => (
          <View key={key} style={styles.rateRow}>
            <Text style={[styles.rateLabel, styles.flex]}>{label}</Text>
            <View style={styles.rateBox}>
              <TextField value={permanent[key]} onChangeText={(t) => setPermanent((r) => ({ ...r, [key]: t }))} placeholder="%" keyboardType="decimal-pad" accessibilityLabel={`${label} rate for permanent staff, percent`} />
            </View>
            <View style={styles.rateBox}>
              <TextField value={casual[key]} onChangeText={(t) => setCasual((r) => ({ ...r, [key]: t }))} placeholder="%" keyboardType="decimal-pad" accessibilityLabel={`${label} rate for casual staff, percent`} />
            </View>
          </View>
        ))}
        <SwitchRow label="Apply penalty rates to Salary workers" value={salary} onChange={setSalary} />
        <Text style={styles.note}>Penalty rates depend on your award or agreement. Check yours at fairwork.gov.au and update these if needed.</Text>
      </Card>

      <Card title="Public holidays" icon={OwnerIcons.calendar}>
        {australian && !state ? (
          <Text style={styles.muted}>Choose your state above to see your public holidays.</Text>
        ) : list.length === 0 ? (
          <Text style={styles.muted}>No public holidays yet. Add the ones that apply to you below.</Text>
        ) : (
          list.map((h, i) => (
            <View key={h.date} style={[styles.holiday, i > 0 && styles.divider]}>
              <View style={styles.flex}>
                <Text style={styles.holidayName}>{h.name}</Text>
                <Text style={styles.muted}>{prettyDate(h.date)}{custom.some((c) => c.date === h.date) ? ' · added by you' : ''}</Text>
              </View>
              <Pressable onPress={() => removeHoliday(h)} accessibilityRole="button" accessibilityLabel={`Remove ${h.name}`} hitSlop={8} style={styles.remove}>
                <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.textSecondary} size={20} />
              </Pressable>
            </View>
          ))
        )}
        {removedShown.length > 0 && (
          <Text style={styles.muted}>
            Removed: {removedShown.map((h) => h.name).join(', ')}.{' '}
            <Text style={styles.link} onPress={() => setRemoved([])} accessibilityRole="link">
              Put them back
            </Text>
          </Text>
        )}
        <Text style={[styles.label, styles.addTitle]}>Add a holiday (e.g. a local show day)</Text>
        <FormField label="Date">
          <DateField label="Holiday date" value={newDate} onChange={setNewDate} />
        </FormField>
        <FormField label="Name">
          <TextField value={newName} onChangeText={setNewName} placeholder="e.g. Show Day" maxLength={60} accessibilityLabel="Holiday name" />
        </FormField>
        <Button label="Add holiday" variant="secondary" onPress={addHoliday} />
      </Card>

      {message && (
        <Text accessibilityRole="alert" style={message.error ? styles.error : styles.success}>
          {message.text}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save'} icon={OwnerIcons.check} onPress={save} disabled={busy} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  note: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
  label: { color: C.text, fontSize: 15, fontWeight: '600' },
  link: { color: C.accent, fontWeight: '700' },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
  success: { color: C.success, fontSize: 15, fontWeight: '600' },
  banner: { gap: 4, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.accentSoft, borderWidth: 1, borderColor: C.accent },
  bannerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  bannerText: { color: C.text, fontSize: 14, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 44, minWidth: 64, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 16, fontWeight: '700' },
  chipTextOn: { color: C.onAccent },
  rateHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  rateRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  rateLabel: { color: C.text, fontSize: 15, fontWeight: '600' },
  rateCol: { width: 92, color: C.textSecondary, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  rateBox: { width: 92 },
  holiday: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  holidayName: { color: C.text, fontSize: 15, fontWeight: '600' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  remove: { padding: 4 },
  addTitle: { marginTop: Spacing.two },
});
