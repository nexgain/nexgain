// NexGain Delivery & Logistics, driver: Scan (a tab). The phone's camera reads
// parcel barcodes (expo-camera), or the driver types the code.
//   Load van:  each scan loads that parcel onto their run, with a progress bar
//              (loaded / parcels for them today). Warns when a parcel is on
//              another driver's run, already scanned, or not on a manifest
//              (they can add it anyway; the office is told).
//   At a stop: finds the parcel and opens its stop (Delivered / Couldn't deliver).
//   Returns:   end of day, marks parcels as returned to the depot.
// When the last parcel is loaded (or they tap "Done loading"), their route is
// planned: the shortest order from where they are, saved for Today.
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { router, useIsFocused, useLocalSearchParams, type Href } from 'expo-router';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { TextField } from '@/components/owner/form';
import { Button, Card, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius } from '@/constants/theme';
import { todayKey } from '@/data/business-time';
import { useCurrentEmployee } from '@/data/current-employee';

import { DlIcons, dlStyles as st, Message, Pills, Progress } from '../components/dl-ui';
import { scanParcel, useDelivery, type ScanResult } from '../data/delivery';
import { planMyRoute } from '../data/location';
import { myStops } from '../data/stats';

const PARCEL_BARCODES: BarcodeType[] = ['code128', 'code39', 'code93', 'qr', 'datamatrix', 'pdf417', 'ean13', 'itf14', 'upc_a'];
const REPEAT_MS = 2500;
type Mode = 'load' | 'stop' | 'return';

export function DriverScanScreen() {
  const params = useLocalSearchParams<{ mode?: Mode }>();
  const d = useDelivery();
  const me = useCurrentEmployee();
  const focused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<Mode>(params.mode === 'return' || params.mode === 'stop' ? params.mode : 'load');
  const [typed, setTyped] = useState('');
  const [last, setLast] = useState<{ code: string; scan: ScanResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastRead = useRef<{ code: string; at: number } | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [planned, setPlanned] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const autoPlanned = useRef<string | null>(null);

  const today = todayKey();
  const mine = myStops(d, me?.id ?? '', today);
  const loaded = mine.filter((p) => ['loaded', 'out', 'delivered', 'failed', 'returned'].includes(p.status)).length;
  const toReturn = mine.filter((p) => p.status === 'failed' || p.status === 'loaded' || p.status === 'out').length;
  const returned = mine.filter((p) => p.status === 'returned').length;

  async function plan() {
    if (planning) return;
    setPlanned(null);
    setPlanning('Planning your route…');
    const depot = d.settings.depotLat !== null && d.settings.depotLng !== null ? { lat: d.settings.depotLat, lng: d.settings.depotLng } : null;
    const r = await planMyRoute(mine, depot, setPlanning);
    setPlanning(null);
    if (r.error) return setPlanned({ text: r.error, tone: 'error' });
    const saved = r.kmBefore !== null && r.kmAfter !== null && r.kmBefore - r.kmAfter >= 1 ? ` That’s about ${Math.round(r.kmBefore - r.kmAfter)} km less driving.` : '';
    setPlanned({
      text: `Route planned: ${r.stops} stop${r.stops === 1 ? '' : 's'} in the shortest order${r.kmAfter !== null ? `, about ${Math.round(r.kmAfter)} km` : ''}.${saved}${r.located < mine.filter((p) => p.status === 'loaded' || p.status === 'out').length ? ' Some addresses weren’t found on the map, so they’re slotted in by postcode.' : ''} Open Today to start.`,
      tone: 'ok',
    });
  }

  // The last parcel is on the van: plan the route straight away (once per load).
  const allLoaded = mode === 'load' && mine.length > 0 && mine.every((p) => p.status !== 'expected' && p.status !== 'arrived');
  const loadKey = `${today}:${mine.length}`;
  useEffect(() => {
    if (!allLoaded || d.sample || autoPlanned.current === loadKey) return;
    autoPlanned.current = loadKey;
    plan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allLoaded, loadKey]);

  async function handle(code: string, addUnknown = false) {
    const clean = code.trim();
    if (!clean || busy) return;
    const now = Date.now();
    if (!addUnknown && lastRead.current && lastRead.current.code === clean && now - lastRead.current.at < REPEAT_MS) return;
    lastRead.current = { code: clean, at: now };
    setBusy(true);
    setError(null);
    const res = await scanParcel(clean, mode, addUnknown);
    setBusy(false);
    if (res.error) return setError(res.error);
    if (!res.scan) return;
    setLast({ code: clean, scan: res.scan });
    if (mode === 'stop' && res.scan.result === 'ok' && res.scan.parcel) {
      router.push({ pathname: '/delivery/stop/[id]', params: { id: res.scan.parcel.id } } as Href);
    }
  }

  const tone = !last ? null : last.scan.result === 'ok' ? 'ok' : last.scan.result === 'already' ? 'info' : 'error';
  const camera = Platform.OS !== 'web' || typeof navigator !== 'undefined';

  return (
    <OwnerScreen>
      <PageHeader title="Scan" subtitle={mode === 'load' ? 'Scan each parcel as it goes in the van.' : mode === 'stop' ? 'Scan a parcel at the door to open its stop.' : 'Scan what you’re bringing back to the depot.'} />
      <Pills
        options={[
          { id: 'load', label: 'Load van' },
          { id: 'stop', label: 'At a stop' },
          { id: 'return', label: 'Returns' },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setLast(null);
        }}
      />

      {mode === 'load' ? (
        <Card>
          <Text style={st.title}>
            {loaded} of {mine.length} loaded
          </Text>
          <Progress value={mine.length ? (loaded / mine.length) * 100 : 0} color={C.accent} />
          {mine.length === 0 ? <Text style={st.muted}>No parcels have been given to you yet. Scanning one loads it onto your run.</Text> : null}
          {planning ? <Message text={planning} tone="info" /> : planned ? <Message text={planned.text} tone={planned.tone} /> : null}
          {loaded > 0 ? (
            <Button
              label={planning ? 'Planning…' : planned?.tone === 'ok' ? 'Plan my route again' : 'Done loading – plan my route'}
              icon={DlIcons.route}
              variant={allLoaded ? 'secondary' : 'primary'}
              onPress={plan}
              disabled={!!planning || d.sample}
            />
          ) : null}
          {planned?.tone === 'ok' ? <Button variant="secondary" label="Open Today" onPress={() => router.push('/delivery/home' as Href)} /> : null}
        </Card>
      ) : mode === 'return' ? (
        <Card>
          <Text style={st.title}>
            {returned} returned · {toReturn} still to bring back
          </Text>
        </Card>
      ) : null}

      <View style={styles.cameraBox}>
        {!camera ? null : !permission ? (
          <Text style={styles.cameraText}>Starting the camera…</Text>
        ) : !permission.granted ? (
          <View style={styles.permission}>
            <Text style={styles.cameraText}>NexGain needs your camera to scan barcodes.</Text>
            <Button label={permission.canAskAgain ? 'Allow camera' : 'Open settings'} onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())} />
          </View>
        ) : focused ? (
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: PARCEL_BARCODES }} onBarcodeScanned={(r) => handle(r.data)} />
        ) : null}
        <View style={styles.frame} pointerEvents="none" />
      </View>

      <Message text={error} />
      {last ? (
        <Card>
          <Message text={`${last.code}: ${last.scan.message}`} tone={tone === 'ok' ? 'ok' : tone === 'info' ? 'info' : 'error'} />
          {last.scan.parcel?.address ? (
            <Text style={st.body}>
              {last.scan.parcel.address}, {last.scan.parcel.suburb} · {last.scan.parcel.recipientName || 'No name'}
            </Text>
          ) : null}
          {last.scan.result === 'unknown' && mode === 'load' ? <Button variant="secondary" label="Add it to my run anyway" onPress={() => handle(last.code, true)} disabled={busy} /> : null}
        </Card>
      ) : null}

      <Card title="Type a code" icon={DlIcons.scan}>
        <TextField
          value={typed}
          onChangeText={setTyped}
          placeholder="The number under the barcode"
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => {
            handle(typed, false);
            setTyped('');
          }}
          accessibilityLabel="Barcode"
        />
        <Button
          label={busy ? 'Checking…' : 'Enter'}
          onPress={() => {
            lastRead.current = null;
            handle(typed);
            setTyped('');
          }}
          disabled={busy || !typed.trim() || d.sample}
        />
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  cameraBox: { height: 280, borderRadius: Radius.large, overflow: 'hidden', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  cameraText: { color: '#fff', fontSize: 14, textAlign: 'center', paddingHorizontal: 16 },
  permission: { gap: 12, padding: 16, alignItems: 'center' },
  frame: { position: 'absolute', left: '12%', right: '12%', top: '30%', bottom: '30%', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', borderRadius: 12 },
});
