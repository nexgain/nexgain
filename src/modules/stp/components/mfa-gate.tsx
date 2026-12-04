// Shows its children only once the owner has passed two-step login (MFA) this
// session. Otherwise: set up an authenticator app (first time) or type the
// 6-digit code. Used before sending to the ATO and before showing TFN digits.
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Platform, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, OwnerIcons } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';

import { mfaState, startMfaSetup, verifyMfaCode, type MfaState } from '../mfa';
import { Note, stpStyles as s } from './ui';

type Setup = { factorId: string; qrCode: string; secret: string; uri: string };

export function MfaGate({ children, reason }: { children: ReactNode; reason: string }) {
  const [state, setState] = useState<MfaState | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    mfaState().then(setState);
  }, []);
  useEffect(check, [check]);

  if (!state) return <ActivityIndicator color={C.accent} />;
  if (state.kind === 'verified') return <>{children}</>;
  if (state.kind === 'error') return <Note tone="danger" title="Couldn’t check your login" action={<Button label="Try again" variant="secondary" onPress={check} />}>{state.message}</Note>;

  async function begin() {
    setBusy(true);
    setError(null);
    const r = await startMfaSetup();
    setBusy(false);
    if ('error' in r) setError(r.error ?? null);
    else setSetup(r);
  }

  async function verify() {
    const factorId = setup?.factorId ?? (state?.kind === 'needs_code' ? state.factorId : null);
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const e = await verifyMfaCode(factorId, code);
    setBusy(false);
    if (e) setError(e);
    else {
      setCode('');
      setSetup(null);
      check();
    }
  }

  const codeField = (
    <>
      <FormField label="6-digit code from your authenticator app" error={error ?? undefined}>
        <TextField value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" placeholder="123456" autoComplete="one-time-code" textContentType="oneTimeCode" accessibilityLabel="Authenticator code" />
      </FormField>
      <Button label={busy ? 'Checking…' : 'Confirm'} icon={OwnerIcons.check} onPress={verify} disabled={busy || code.length !== 6} />
    </>
  );

  return (
    <Card title="Confirm it’s you" icon={OwnerIcons.info}>
      <Text style={s.muted}>{reason} For security, payroll tax details need two-step login with an authenticator app (like Google Authenticator or Microsoft Authenticator).</Text>
      {state.kind === 'needs_code' ? (
        codeField
      ) : setup ? (
        <View style={s.gap}>
          <Text style={s.text}>1. Open your authenticator app and scan this code{Platform.OS === 'web' ? '' : ' (or tap “Open authenticator app”)'}.</Text>
          <Image source={{ uri: setup.qrCode }} style={{ width: 180, height: 180, alignSelf: 'center' }} contentFit="contain" accessibilityLabel="QR code for your authenticator app" />
          <Text style={s.muted}>Can’t scan it? Type this key in instead:</Text>
          <Text style={s.big} selectable>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</Text>
          <View style={s.buttons}>
            <Button label="Copy key" variant="secondary" onPress={() => Clipboard.setStringAsync(setup.secret)} />
            {Platform.OS !== 'web' ? <Button label="Open authenticator app" variant="secondary" onPress={() => Linking.openURL(setup.uri).catch(() => {})} /> : null}
          </View>
          <Text style={s.text}>2. Type the 6-digit code it shows.</Text>
          {codeField}
        </View>
      ) : (
        <>
          {error ? <Note tone="danger">{error}</Note> : null}
          <Button label={busy ? 'Starting…' : 'Set up two-step login'} onPress={begin} disabled={busy} />
        </>
      )}
    </Card>
  );
}
