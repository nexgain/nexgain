// Integrations › Card readers & tills (Retail, Café / restaurant, Booking,
// Entertainment & Leisure, E-commerce). Connect a card reader (Zeller, bank
// EFTPOS via Linkly, Windcave, Shift4 Smartpay, Quest, Tyro) or a till (FPOS),
// give each a friendly name, test it, disconnect / reconnect; open the till;
// upload FPOS sales or a card reader's report; link unmatched payments; and
// "My reader isn't listed".
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import {
  addFposTill,
  BANKS,
  connectReader,
  CSV_FIELD_LABEL,
  disconnectReader,
  guessColumns,
  importSales,
  loadProviderStates,
  loadReaders,
  loadTyroTerminals,
  loadUnmatchedPayments,
  parseCsv,
  providerInfo,
  PROVIDERS,
  renameReader,
  requestReader,
  rowsToSales,
  searchProviders,
  STATE_LABEL,
  testReader,
  type CardReader,
  type CsvField,
  type LiveState,
  type ProviderInfo,
  type ProviderKey,
  type ReaderProvider,
} from '@/data/card-readers';
import { Chips, PickField } from '@/systems/ecommerce/components/ec-form';

import { TerminalPicture } from './terminal-picture';

export const READER_SYSTEMS = ['retail', 'hospitality', 'bookings', 'leisure', 'ecommerce'] as const;
/** "/retail/till", "/hospitality/card-readers"... */
export const readerHref = (system: string | undefined, page: 'card-readers' | 'till' | 'unmatched-payments') => `/${system ?? 'retail'}/${page}` as Href;

const STATE_TONE: Record<LiveState, 'success' | 'info' | 'warning'> = { live: 'success', test: 'info', waiting: 'warning' };
const READER_STATUS: Record<CardReader['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  connected: { label: 'Connected', tone: 'success' },
  waiting_approval: { label: 'Waiting on approval', tone: 'warning' },
  error: { label: 'Needs checking', tone: 'danger' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
};

export function CardReadersScreen() {
  const business = useBusiness();
  const system = business?.systemType;
  const [readers, setReaders] = useState<CardReader[] | null>(null);
  const [states, setStates] = useState<Partial<Record<ProviderKey, LiveState>>>({});
  const [unmatched, setUnmatched] = useState(0);
  const [adding, setAdding] = useState<ProviderInfo | null>(null);
  const [q, setQ] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploading, setUploading] = useState<'fpos' | 'card' | null>(null);
  const reload = useCallback(() => {
    loadReaders().then(setReaders);
    loadProviderStates().then((r) => r.data && setStates(r.data.states));
    loadUnmatchedPayments().then((u) => setUnmatched(u.length));
  }, []);
  useFocusEffect(reload);
  const cardReaders = (readers ?? []).filter((r) => r.provider !== 'fpos');
  const tills = (readers ?? []).filter((r) => r.provider === 'fpos');

  return (
    <OwnerScreen>
      <PageHeader title="Card readers & tills" subtitle="Connect your card machine, so every payment is linked to the order it paid for." onBack={() => goBack()} />
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button label="Open the till" onPress={() => router.push(readerHref(system, 'till'))} />
        </View>
        {unmatched > 0 ? (
          <View style={styles.flex}>
            <Button label={`Unmatched payments (${unmatched})`} variant="secondary" onPress={() => router.push(readerHref(system, 'unmatched-payments'))} />
          </View>
        ) : null}
      </View>
      {note ? <Text style={note.ok ? styles.ok : styles.error}>{note.text}</Text> : null}

      <Text style={styles.heading}>Your readers</Text>
      {readers === null ? <ActivityIndicator color={C.accent} /> : null}
      {readers && cardReaders.length === 0 ? <Text style={styles.muted}>No card readers yet. Add yours below.</Text> : null}
      {cardReaders.map((r) => (
        <ReaderRow key={r.id} r={r} onChanged={reload} onNote={setNote} />
      ))}
      {tills.map((r) => (
        <ReaderRow key={r.id} r={r} onChanged={reload} onNote={setNote} />
      ))}

      {adding ? (
        <ConnectCard
          info={adding}
          readers={cardReaders}
          onDone={(text) => {
            setAdding(null);
            if (text) setNote({ ok: true, text });
            reload();
          }}
        />
      ) : (
        <>
          <Text style={styles.heading}>Add a card reader or till</Text>
          <View style={styles.search}>
            <TextInput value={q} onChangeText={setQ} placeholder="Search, e.g. CommBank, Zeller, FPOS" placeholderTextColor={C.textSecondary} style={styles.searchInput} accessibilityLabel="Search card readers" />
          </View>
          <View style={styles.group}>
            {searchProviders(q).map((p, i) => {
              const state = states[p.id];
              return (
                <Pressable key={p.id} onPress={() => setAdding(p)} accessibilityRole="button" accessibilityLabel={`Connect ${p.name}`} style={({ pressed }) => [styles.provider, i > 0 && styles.divider, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text style={styles.name}>{p.name}</Text>
                    <Text style={styles.muted}>{p.sub}</Text>
                    {p.id === 'linkly' ? <Text style={styles.small}>{BANKS.filter((b) => b !== 'Other bank').join(' · ')}</Text> : null}
                  </View>
                  {state ? <Badge label={STATE_LABEL[state]} tone={STATE_TONE[state]} /> : null}
                </Pressable>
              );
            })}
          </View>
          <NotListed onDone={(t) => setNote({ ok: true, text: t })} />
        </>
      )}

      <Text style={styles.heading}>Upload sales</Text>
      <Text style={styles.muted}>Uploading the same file again never doubles anything. Card payments are matched to the till sale they paid for.</Text>
      {uploading ? (
        <CsvImport kind={uploading} readers={cardReaders} onDone={(t) => (setUploading(null), t && setNote({ ok: true, text: t }), reload())} />
      ) : (
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button label="FPOS sales (CSV)" variant="secondary" onPress={() => setUploading('fpos')} />
          </View>
          <View style={styles.flex}>
            <Button label="Card reader report (CSV)" variant="secondary" onPress={() => setUploading('card')} />
          </View>
        </View>
      )}
      <Text style={styles.small}>
        “Live” readers take real payments. “Test mode” uses the provider’s test system. “Waiting on approval” means the provider hasn’t approved NexGain yet: you can save your reader now, and its payments
        start working once they do.
      </Text>
    </OwnerScreen>
  );
}

function ReaderRow({ r, onChanged, onNote }: { r: CardReader; onChanged: () => void; onNote: (n: { ok: boolean; text: string }) => void }) {
  const info = providerInfo(r.provider);
  const [busy, setBusy] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const status = READER_STATUS[r.status];
  return (
    <Card>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.name}>{r.name}</Text>
          <Text style={styles.muted}>
            {info?.name ?? r.provider}
            {r.terminalId ? ` · ${r.terminalId}` : ''}
            {typeof r.details.bank === 'string' && r.details.bank ? ` · ${r.details.bank}` : ''}
          </Text>
          {r.lastError ? <Text style={styles.error}>{r.lastError}</Text> : null}
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>
      {renaming !== null ? (
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField value={renaming} onChangeText={setRenaming} accessibilityLabel="New name" />
          </View>
          <Button
            label="Save"
            onPress={async () => {
              const res = await renameReader(r.id, renaming);
              setRenaming(null);
              if (res.error) onNote({ ok: false, text: res.error });
              onChanged();
            }}
          />
        </View>
      ) : null}
      <View style={styles.links}>
        {r.provider !== 'fpos' ? (
          <Pressable
            onPress={async () => {
              setBusy('test');
              const res = await testReader(r.id);
              setBusy(null);
              onNote({ ok: !!res.data?.ok, text: res.error ?? res.data?.message ?? '' });
              onChanged();
            }}
            accessibilityRole="button"
            hitSlop={8}>
            <Text style={styles.link}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => setRenaming(r.name)} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>Rename</Text>
        </Pressable>
        <Pressable
          onPress={async () => {
            const res = await disconnectReader(r.id);
            onNote(res.error ? { ok: false, text: res.error } : { ok: true, text: `${r.name} disconnected. Add it again any time to reconnect.` });
            onChanged();
          }}
          accessibilityRole="button"
          hitSlop={8}>
          <Text style={styles.linkMuted}>Disconnect</Text>
        </Pressable>
      </View>
    </Card>
  );
}

function ConnectCard({ info, readers, onDone }: { info: ProviderInfo; readers: CardReader[]; onDone: (message: string | null) => void }) {
  const [name, setName] = useState(info.id === 'fpos' ? 'FPOS till' : 'Front counter');
  const [fields, setFields] = useState<Record<string, string>>(info.id === 'linkly' ? { bank: 'CommBank' } : {});
  const [tyro, setTyro] = useState<{ tid: string; name: string }[] | null>(null);
  const [fposReader, setFposReader] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (info.id === 'tyro') loadTyroTerminals().then(setTyro);
    }, [info.id]),
  );
  const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));

  async function connect() {
    setBusy(true);
    setError(null);
    if (info.id === 'fpos') {
      const card = readers.find((r) => r.id === fposReader);
      const res = await addFposTill(name, card?.id ?? null, card?.provider ?? '');
      setBusy(false);
      if (res.error) return setError(res.error);
      return onDone('FPOS added. Upload its sales export under “Upload sales” below.');
    }
    const res = await connectReader(info.id as ReaderProvider, name, fields);
    if (res.error || !res.data) {
      setBusy(false);
      return setError(res.error ?? 'It didn’t connect.');
    }
    // Test straight away (Zeller / Quest: saved, waiting on approval).
    const id = String(res.data.reader.id);
    const t = res.data.reader.status === 'connected' ? await testReader(id) : null;
    setBusy(false);
    onDone(t ? (t.data?.ok ? `${name} is connected. ${t.data.message}` : `${name} is saved, but the test said: ${t.error ?? t.data?.message}`) : `${name} is saved. ${res.data.message}`);
  }

  return (
    <Card title={`Connect ${info.name}`}>
      <TerminalPicture spot={info.spot} label={info.spotLabel} />
      {info.steps.map((s, i) => (
        <View key={s} style={styles.step}>
          <Text style={styles.stepNo}>{i + 1}</Text>
          <Text style={[styles.body, styles.flex]}>{s}</Text>
        </View>
      ))}
      <FormField label={info.id === 'fpos' ? 'Till name' : 'Reader name (e.g. Front counter, Bar)'}>
        <TextField value={name} onChangeText={setName} accessibilityLabel="Reader name" />
      </FormField>
      {info.id === 'linkly' ? <Chips options={BANKS.map((b) => ({ id: b, label: b }))} value={fields.bank ?? null} onChange={(b) => set('bank', b)} /> : null}
      {info.id === 'tyro' ? (
        tyro === null ? (
          <ActivityIndicator color={C.accent} />
        ) : tyro.length === 0 ? (
          <Text style={styles.error}>No Tyro machines paired yet. Pair one in Integrations › Sales & payments › Tyro first.</Text>
        ) : (
          <Chips options={tyro.map((t) => ({ id: t.tid, label: `${t.name} (${t.tid})` }))} value={fields.tid ?? null} onChange={(tid) => set('tid', tid)} />
        )
      ) : null}
      {info.id === 'fpos' ? (
        <PickField
          label="The card reader your FPOS uses"
          value={fposReader}
          options={readers.map((r) => ({ id: r.id, label: `${r.name} (${providerInfo(r.provider)?.name ?? r.provider})` }))}
          onChange={setFposReader}
          allowNone="Square, Stripe, or not connected here"
        />
      ) : null}
      {info.fields
        .filter((f) => f.key !== 'bank' && f.key !== 'tid')
        .map((f) => (
          <FormField key={f.key} label={f.label}>
            <TextField
              value={fields[f.key] ?? ''}
              onChangeText={(v) => set(f.key, v)}
              secureTextEntry={f.secret}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={f.keyboard === 'number-pad' ? 'number-pad' : 'default'}
              placeholder={f.placeholder}
              accessibilityLabel={f.label}
            />
          </FormField>
        ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label={busy ? 'Connecting…' : info.id === 'fpos' ? 'Add FPOS' : 'Connect & test'} disabled={busy} onPress={connect} />
      <Button label="Cancel" variant="secondary" onPress={() => onDone(null)} />
      <Text style={styles.small}>Passwords, keys and codes are sent straight to NexGain’s server and stored encrypted. The app never shows them again.</Text>
    </Card>
  );
}

function NotListed({ onDone }: { onDone: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!open) return <Button label="My reader isn’t listed" variant="secondary" onPress={() => setOpen(true)} />;
  return (
    <Card title="Which card reader or till do you use?">
      <TextField value={name} onChangeText={setName} placeholder="e.g. Square, SumUp, Swiftpos" accessibilityLabel="Card reader name" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button
        label="Send"
        onPress={async () => {
          const r = await requestReader(name);
          if (r.error) return setError(r.error);
          setOpen(false);
          setName('');
          onDone('Thanks! We’ve noted it. The most-asked-for readers get connected first.');
        }}
      />
    </Card>
  );
}

/** Upload a CSV: pick the file, check the columns, upload. */
function CsvImport({ kind, readers, onDone }: { kind: 'fpos' | 'card'; readers: CardReader[]; onDone: (message: string | null) => void }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [map, setMap] = useState<Partial<Record<CsvField, number>>>({});
  const [source, setSource] = useState<ReaderProvider>((readers[0]?.provider as ReaderProvider | undefined) ?? 'linkly');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const header = rows?.[0] ?? [];
  const needed: CsvField[] = kind === 'fpos' ? ['date', 'time', 'reference', 'item', 'quantity', 'amount', 'sku', 'gst', 'payment', 'terminal', 'staff'] : ['date', 'time', 'reference', 'amount', 'tip', 'card', 'terminal'];
  const preview = rows ? rowsToSales(rows.slice(1), map, kind === 'fpos' ? 'till' : 'card') : null;

  return (
    <Card title={kind === 'fpos' ? 'Upload FPOS sales' : 'Upload a card reader report'}>
      <Text style={styles.muted}>
        {kind === 'fpos'
          ? 'In FPOS: Reports › Sales (by item) › Export as CSV.'
          : 'From your card machine’s website or app (Zeller Dashboard, Windcave Payline, your bank’s merchant portal...): Transactions › Export as CSV.'}
      </Text>
      {kind === 'card' ? (
        <Chips options={PROVIDERS.filter((p) => p.id !== 'fpos' && p.id !== 'tyro').map((p) => ({ id: p.id, label: p.name }))} value={source} onChange={(v) => setSource(v as ReaderProvider)} />
      ) : null}
      {!rows ? (
        <Button
          label="Choose the CSV file"
          onPress={async () => {
            const r = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'], copyToCacheDirectory: true });
            if (r.canceled) return;
            try {
              const text = await (await fetch(r.assets[0].uri)).text();
              const parsed = parseCsv(text);
              if (parsed.length < 2) return setError('That file has no rows.');
              setRows(parsed);
              setMap(guessColumns(parsed[0]));
              setError(null);
            } catch {
              setError('That file couldn’t be read. Save it as CSV and try again.');
            }
          }}
        />
      ) : (
        <>
          <Text style={styles.body}>Check which column is which (NexGain guessed):</Text>
          {needed.map((f) => (
            <PickField
              key={f}
              label={CSV_FIELD_LABEL[f]}
              value={map[f] === undefined ? null : String(map[f])}
              options={header.map((h, i) => ({ id: String(i), label: h || `Column ${i + 1}`, detail: rows[1]?.[i] ?? '' }))}
              onChange={(v) => setMap((m) => ({ ...m, [f]: v === null ? undefined : Number(v) }))}
              allowNone="Not in this file"
            />
          ))}
          {preview ? (
            <Text style={styles.body}>
              {preview.sales.length} {kind === 'fpos' ? 'sales' : 'payments'} found{preview.skipped ? ` (${preview.skipped} rows without a date or amount skipped)` : ''}.
            </Text>
          ) : null}
          <Button
            label={busy ? 'Uploading…' : 'Upload'}
            disabled={busy || !preview?.sales.length || map.date === undefined || map.amount === undefined}
            onPress={async () => {
              setBusy(true);
              const r = await importSales(kind === 'fpos' ? 'fpos' : source, preview!.sales);
              setBusy(false);
              if ('error' in r) return setError(r.error);
              onDone(`${r.added} new ${kind === 'fpos' ? 'sale' : 'payment'}${r.added === 1 ? '' : 's'} came in (the rest were already in NexGain).`);
            }}
          />
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label="Cancel" variant="secondary" onPress={() => onDone(null)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  heading: { color: C.text, fontSize: 18, fontWeight: '700', marginTop: Spacing.two },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  body: { color: C.text, fontSize: 15, lineHeight: 21 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  ok: { color: C.success, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 14, lineHeight: 20 },
  group: { backgroundColor: C.surface, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three },
  provider: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three, minHeight: 60 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  pressed: { opacity: 0.7 },
  links: { flexDirection: 'row', gap: Spacing.four, marginTop: Spacing.one, flexWrap: 'wrap' },
  link: { color: C.accent, fontSize: 15, fontWeight: '600' },
  linkMuted: { color: C.textSecondary, fontSize: 15 },
  search: { minHeight: 44, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, paddingHorizontal: Spacing.three, justifyContent: 'center' },
  searchInput: { color: C.text, fontSize: 15, minHeight: 42 },
  step: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start' },
  stepNo: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.accentSoft, color: C.accent, textAlign: 'center', lineHeight: 24, fontWeight: '800', overflow: 'hidden' },
});
