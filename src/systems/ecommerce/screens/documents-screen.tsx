// NexGain E-commerce: Documents (More › Documents). Policies (returns,
// shipping, privacy, terms, warranty: the AI writes a draft from your
// settings for you to check), certificates, contracts, licences, insurance and
// supplier files, with expiry reminders (30 days before) and staff access.
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';

import { Chips } from '../components/ec-form';
import { ecStyles as s } from '../components/ec-ui';
import { DOCUMENT_KIND_LABEL, documents, draftPolicy, fileUrl, POLICY_TEMPLATES, uploadFile, type DocumentKind, type EcDocument, type PolicyKind } from '../data/planning';
import { dayKey } from '../data/reports';

const blank = (kind: DocumentKind = 'other'): EcDocument => ({ id: null, title: '', kind, body: '', filePath: null, expiresOn: null, staffCanSee: false, notes: '' });

export function EcommerceDocumentsScreen() {
  const [list, setList] = useState<EcDocument[] | null>(null);
  const [edit, setEdit] = useState<EcDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [kind, setKind] = useState<DocumentKind | 'all'>('all');
  const reload = useCallback(() => {
    documents.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const soon = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return dayKey(d);
  })();
  const shown = (list ?? []).filter((d) => kind === 'all' || d.kind === kind);
  const missingPolicies = POLICY_TEMPLATES.filter((p) => !(list ?? []).some((d) => d.kind === 'policy' && d.title === p.title));

  const draft = async (p: (typeof POLICY_TEMPLATES)[number]) => {
    setBusy(true);
    const r = await draftPolicy(p.id as PolicyKind, '');
    setBusy(false);
    if (r.error) return setMsg(r.error);
    setEdit({ ...blank('policy'), title: p.title, body: r.text ?? '', staffCanSee: true });
  };

  return (
    <OwnerScreen>
      <PageHeader title="Documents" subtitle="Policies, certificates, contracts and files." onBack={() => goBack('/ecommerce/menu' as never)} />
      {edit ? (
        <Card title={edit.id ? edit.title : 'New document'}>
          <FormField label="Title">
            <TextField value={edit.title} onChangeText={(title) => setEdit({ ...edit, title })} accessibilityLabel="Title" />
          </FormField>
          <Chips options={(Object.keys(DOCUMENT_KIND_LABEL) as DocumentKind[]).map((id) => ({ id, label: DOCUMENT_KIND_LABEL[id] }))} value={edit.kind} onChange={(k) => setEdit({ ...edit, kind: k as DocumentKind })} />
          <FormField label="Text (policies, notes)">
            <TextField value={edit.body} onChangeText={(body) => setEdit({ ...edit, body })} multiline accessibilityLabel="Text" />
          </FormField>
          <View style={s.row}>
            <Text style={[s.body, s.flex]}>{edit.filePath ? `File: ${edit.filePath.split('/').pop()}` : 'No file attached'}</Text>
            <Button
              label={edit.filePath ? 'Replace file' : 'Attach file'}
              variant="secondary"
              onPress={async () => {
                const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true });
                if (r.canceled) return;
                const a = r.assets[0];
                if ((a.size ?? 0) > 15 * 1024 * 1024) return setMsg('That file is over 15MB.');
                try {
                  const pdf = (a.mimeType ?? '').includes('pdf');
                  const path = await uploadFile(a.uri, 'documents', a.mimeType || 'application/octet-stream', pdf ? 'pdf' : (a.mimeType ?? '').includes('png') ? 'png' : 'jpg');
                  setEdit({ ...edit, filePath: path });
                } catch (e) {
                  setMsg(e instanceof Error ? e.message : 'Couldn’t upload.');
                }
              }}
            />
          </View>
          <FormField label="Expires (YYYY-MM-DD, optional)">
            <TextField value={edit.expiresOn ?? ''} onChangeText={(t) => setEdit({ ...edit, expiresOn: t || null })} accessibilityLabel="Expiry date" />
          </FormField>
          <SwitchRow label="Staff can see it" value={edit.staffCanSee} onChange={(staffCanSee) => setEdit({ ...edit, staffCanSee })} />
          {edit.kind === 'policy' ? <Text style={s.small}>AI drafts are a starting point. Check them (ideally with a lawyer) before putting them on your store.</Text> : null}
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.title.trim()) return setMsg('Give it a title.');
              if (edit.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(edit.expiresOn)) return setMsg('Enter the date as YYYY-MM-DD.');
              const r = await documents.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await documents.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="Add a document" onPress={() => setEdit(blank())} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {!edit && missingPolicies.length && list ? (
        <Card title="Policies your store needs">
          <Text style={s.muted}>The AI writes a draft from your store settings (Australian Consumer Law, Privacy Act). You check and edit it.</Text>
          {missingPolicies.map((p) => (
            <Button key={p.id} label={busy ? 'Writing…' : `Draft “${p.title}”`} variant="secondary" disabled={busy} onPress={() => draft(p)} />
          ))}
        </Card>
      ) : null}
      <Chips options={[{ id: 'all', label: 'All' }, ...(Object.keys(DOCUMENT_KIND_LABEL) as DocumentKind[]).map((id) => ({ id, label: DOCUMENT_KIND_LABEL[id] }))]} value={kind} onChange={(k) => setKind(k as DocumentKind | 'all')} />
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && shown.length === 0 ? <Text style={s.muted}>Nothing here yet.</Text> : null}
      {shown.length ? (
        <View style={s.listCard}>
          {shown.map((d, i) => (
            <Pressable key={d.id} onPress={() => setEdit(d)} accessibilityRole="button" style={({ pressed }) => [s.row, { paddingVertical: 12 }, i > 0 && s.divider, pressed && s.pressed]}>
              <View style={s.flex}>
                <Text style={s.title}>{d.title}</Text>
                <Text style={s.small}>
                  {DOCUMENT_KIND_LABEL[d.kind]}
                  {d.expiresOn ? ` · expires ${d.expiresOn}` : ''}
                  {d.staffCanSee ? ' · staff can see' : ''}
                </Text>
              </View>
              {d.expiresOn && d.expiresOn < today ? <Badge label="Expired" tone="danger" /> : d.expiresOn && d.expiresOn <= soon ? <Badge label="Expires soon" tone="warning" /> : null}
              {d.filePath ? (
                <Button
                  label="Open"
                  variant="secondary"
                  onPress={async () => {
                    const u = await fileUrl(d.filePath!);
                    if (u) Linking.openURL(u);
                  }}
                />
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </OwnerScreen>
  );
}
