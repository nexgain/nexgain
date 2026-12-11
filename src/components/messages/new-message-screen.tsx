import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KeyboardAvoider } from '@/components/keyboard/keyboard-aware';
import { Avatar, back, Glyph, Header, MessageIcons } from '@/components/messages/parts';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import {
  choosePhotoSource,
  loadPeople,
  MAX_PHOTOS,
  pickPhotos,
  startConversation,
  useInbox,
  usePeople,
  type LocalPhoto,
  type MessageKind,
} from '@/data/messages';
import { systemOf } from '@/data/systems';
import { messagesPath, type MessagesRole } from '@/lib/messages-nav';

/**
 * New message.
 *   Owner:  one worker, several (a team message: replies come back privately),
 *           or All team; Message or Alert.
 *   Worker: the owner, one co-worker, or several co-workers (a group chat).
 * Photos from the camera or library. `?to=<user id>` starts with that person
 * chosen (and opens your existing chat with them, if there is one).
 */
export function NewMessageScreen({ role }: { role: MessagesRole }) {
  const params = useLocalSearchParams<{ to?: string }>();
  const business = useBusiness();
  const system = systemOf(business);
  const inbox = useInbox();
  const people = usePeople();
  const [chosen, setChosen] = useState<string[]>(params.to ? [params.to] : []);
  const [allTeam, setAllTeam] = useState(false);
  const [kind, setKind] = useState<MessageKind>('message');
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOwner = role === 'owner';

  useEffect(() => {
    loadPeople().catch(() => {});
  }, []);

  // Replying to the owner (or anyone) you already have a chat with: carry on there.
  useEffect(() => {
    if (!params.to || !inbox) return;
    const existing = inbox.find((c) => c.kind === 'direct' && c.members.length === 1 && c.members[0].userId === params.to && !c.members[0].left);
    if (existing) router.replace(messagesPath(role, system, existing.id) as Href);
  }, [params.to, inbox, role, system]);

  const list = people ?? [];
  const workers = list.filter((p) => !p.isOwner);
  const toggle = (id: string) => {
    setAllTeam(false);
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };
  const recipients = allTeam ? workers.length : chosen.length;
  const group = !isOwner && chosen.length > 1;

  async function addPhotos() {
    setError(null);
    const source = await choosePhotoSource();
    if (!source) return;
    try {
      const picked = await pickPhotos(source, MAX_PHOTOS - photos.length);
      setPhotos((p) => [...p, ...picked].slice(0, MAX_PHOTOS));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t add that photo.');
    }
  }

  async function send() {
    if (!business?.id || sending) return;
    if (!recipients) return setError('Choose who to send it to.');
    if (!text.trim() && !photos.length) return setError('Type a message or add a photo.');
    setSending(true);
    setError(null);
    const r = await startConversation({ businessId: business.id, to: allTeam ? [] : chosen, allTeam, kind, body: text, photos, title: group ? title : '' });
    setSending(false);
    if (!r.ok) return setError(r.message);
    router.replace(messagesPath(role, system, r.conversationId) as Href);
  }

  return (
    <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
      <KeyboardAvoider>
        <Header title="New message" onBack={() => back(messagesPath(role, system) as Href)} />
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>To</Text>
          {people === null ? (
            <ActivityIndicator color={C.accent} />
          ) : list.length === 0 ? (
            <Text style={styles.muted}>
              {isOwner
                ? 'No one to message yet. Workers appear here once they’ve joined your business in the NexGain app.'
                : 'No one to message yet.'}
            </Text>
          ) : (
            <View style={styles.group}>
              {isOwner && workers.length > 1 && (
                <PersonRow
                  name="All team"
                  role={`Everyone (${workers.length} people)`}
                  team
                  on={allTeam}
                  onPress={() => {
                    setAllTeam((a) => !a);
                    setChosen([]);
                  }}
                />
              )}
              {list.map((p, i) => (
                <PersonRow key={p.userId} name={p.name} role={p.role} on={allTeam ? !p.isOwner : chosen.includes(p.userId)} divider={i > 0 || (isOwner && workers.length > 1)} onPress={() => toggle(p.userId)} />
              ))}
            </View>
          )}
          {isOwner && chosen.length > 1 && !allTeam && <Text style={styles.hint}>A team message: each person’s reply comes back to you privately.</Text>}
          {group && (
            <>
              <Text style={styles.hint}>A group chat: everyone in it sees every message.</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="Group name (optional)"
                placeholderTextColor={C.textMuted}
                maxLength={100}
                style={styles.field}
              />
            </>
          )}

          {isOwner && (
            <>
              <Text style={styles.label}>Type</Text>
              <View style={styles.segment}>
                {(['message', 'alert'] as const).map((k) => (
                  <Pressable
                    key={k}
                    onPress={() => setKind(k)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: kind === k }}
                    style={[styles.segmentItem, kind === k && (k === 'alert' ? styles.segmentAlert : styles.segmentOn)]}>
                    {k === 'alert' && <Glyph name={MessageIcons.alert} color={kind === k ? C.warning : C.textSecondary} size={14} />}
                    <Text style={[styles.segmentText, kind === k && (k === 'alert' ? styles.segmentAlertText : styles.segmentOnText)]}>
                      {k === 'alert' ? 'Alert' : 'Message'}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {kind === 'alert' && <Text style={styles.hint}>For important notices, e.g. “Shop closed Monday”. Alerts stand out and stay at the top of their inbox until read.</Text>}
            </>
          )}

          <Text style={styles.label}>Message</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={kind === 'alert' ? 'e.g. Shop closed Monday for the public holiday' : 'Type your message'}
            placeholderTextColor={C.textMuted}
            multiline
            maxLength={4000}
            style={[styles.field, styles.message]}
          />
          <View style={styles.photos}>
            {photos.map((p, i) => (
              <View key={p.uri}>
                <Image source={{ uri: p.uri }} style={styles.thumb} contentFit="cover" />
                <Pressable onPress={() => setPhotos((l) => l.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel="Remove photo" hitSlop={6} style={styles.thumbRemove}>
                  <Glyph name={MessageIcons.close} color="#FFFFFF" size={10} />
                </Pressable>
              </View>
            ))}
            {photos.length < MAX_PHOTOS && (
              <Pressable onPress={addPhotos} accessibilityRole="button" style={styles.addPhoto}>
                <Glyph name={MessageIcons.camera} color={C.accent} size={20} />
                <Text style={styles.addPhotoText}>Add photos</Text>
              </Pressable>
            )}
          </View>

          {error && <Text style={styles.error}>{error}</Text>}
          <Pressable onPress={send} disabled={sending} accessibilityRole="button" style={[styles.send, kind === 'alert' && styles.sendAlert, sending && styles.disabled]}>
            {sending ? (
              <ActivityIndicator color={C.onAccent} />
            ) : (
              <Text style={styles.sendText}>
                {kind === 'alert' ? 'Send alert' : 'Send'}
                {recipients > 1 ? ` to ${allTeam ? 'all team' : `${recipients} people`}` : ''}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoider>
    </SafeAreaView>
  );
}

function PersonRow({ name, role, on, onPress, team, divider }: { name: string; role: string; on: boolean; onPress: () => void; team?: boolean; divider?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [styles.person, divider && styles.divider, pressed && styles.pressed]}>
      <Avatar name={name} kind={team ? 'team' : 'direct'} />
      <View style={styles.flex}>
        <Text style={styles.personName}>{name}</Text>
        <Text style={styles.muted}>{role}</Text>
      </View>
      <Glyph name={on ? MessageIcons.check : MessageIcons.circle} color={on ? C.accent : C.textMuted} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.background },
  content: { padding: Spacing.three, gap: Spacing.two, paddingBottom: Spacing.six },
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
  label: { color: C.textSecondary, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginTop: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  hint: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  group: { backgroundColor: C.surface, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two, minHeight: 56 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  personName: { color: C.text, fontSize: 16, fontWeight: '600' },
  segment: { flexDirection: 'row', gap: Spacing.two },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  segmentOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  segmentAlert: { borderColor: C.warning, backgroundColor: C.warningSoft },
  segmentText: { color: C.textSecondary, fontSize: 15, fontWeight: '600' },
  segmentOnText: { color: C.accent },
  segmentAlertText: { color: C.warning },
  field: {
    borderWidth: 1,
    borderColor: C.inputBorder,
    borderRadius: Radius.medium,
    backgroundColor: C.surface,
    color: C.text,
    fontSize: 16,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    minHeight: 48,
  },
  message: { minHeight: 120, textAlignVertical: 'top' },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  thumb: { width: 72, height: 72, borderRadius: Radius.medium },
  thumbRemove: { position: 'absolute', top: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  addPhoto: {
    height: 72,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  addPhotoText: { color: C.accent, fontSize: 13, fontWeight: '600' },
  error: { color: C.danger, fontSize: 14 },
  send: { backgroundColor: C.accent, borderRadius: Radius.medium, minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: Spacing.two },
  sendAlert: { backgroundColor: C.warning },
  disabled: { opacity: 0.6 },
  sendText: { color: C.onAccent, fontSize: 16, fontWeight: '700' },
});
