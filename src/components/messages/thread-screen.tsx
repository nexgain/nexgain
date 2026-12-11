import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KeyboardAvoider } from '@/components/keyboard/keyboard-aware';
import { back, Glyph, Header, MessageIcons, PhotoGrid } from '@/components/messages/parts';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import {
  choosePhotoSource,
  conversationName,
  loadThread,
  markRead,
  MAX_PHOTOS,
  myMessagingId,
  pickPhotos,
  readBy,
  sendMessage,
  useInbox,
  useThreads,
  type LocalPhoto,
  type Message,
  type MessageKind,
} from '@/data/messages';
import { systemOf } from '@/data/systems';
import { messagesPath, type MessagesRole } from '@/lib/messages-nav';

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });

/**
 * One conversation: the messages (alerts stand out), photos (tap for full
 * screen), "Read by 6 of 8" under the owner's team messages and alerts, and the
 * reply box. Opening it marks everything read.
 */
export function ThreadScreen({ role }: { role: MessagesRole }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const business = useBusiness();
  const system = systemOf(business);
  const inboxHref = messagesPath(role, system) as Href;
  const thread = useThreads()[id ?? ''];
  const item = useInbox()?.find((c) => c.id === id) ?? null;
  const me = myMessagingId();
  const [missing, setMissing] = useState(false);
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [kind, setKind] = useState<MessageKind>('message');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (!id) return;
    loadThread(id).then((t) => setMissing(!t)).catch(() => setMissing(true));
  }, [id]);

  // Read as soon as it's open, and again as new messages arrive while it's open.
  const count = thread?.messages.length ?? 0;
  useEffect(() => {
    if (id && count > 0) markRead(id).catch(() => {});
  }, [id, count]);

  const members = thread?.members ?? [];
  const others = members.filter((m) => m.userId !== me);
  const iAmOwner = members.find((m) => m.userId === me)?.isOwner ?? role === 'owner';
  const convKind = item?.kind ?? (others.length > 1 ? 'group' : 'direct');
  const name = item ? conversationName(item) : others.length === 1 ? others[0].name : 'Conversation';
  const owner = others.find((m) => m.isOwner);
  // Team messages: only the owner posts; workers reply privately.
  const workerInTeam = convKind === 'team' && !iAmOwner;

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
    if (!id || !business?.id || sending) return;
    if (!text.trim() && !photos.length) return;
    setSending(true);
    setError(null);
    const r = await sendMessage({ businessId: business.id, conversationId: id, kind, body: text, photos });
    setSending(false);
    if (!r.ok) return setError(r.message);
    setText('');
    setPhotos([]);
    setKind('message');
  }

  /** A worker replying to a team message: their one-to-one chat with the owner. */
  function replyPrivately() {
    if (!owner) return;
    router.push({ pathname: messagesPath(role, system, 'new'), params: { to: owner.userId } } as unknown as Href);
  }

  if (missing) {
    return (
      <SafeAreaView style={styles.page} edges={['top']}>
        <Header title="Conversation" onBack={() => back(inboxHref)} />
        <Text style={styles.center}>This conversation isn’t available any more.</Text>
      </SafeAreaView>
    );
  }

  const messages = thread?.messages ?? [];
  const subtitle =
    convKind === 'team' ? `Team message · ${others.filter((m) => !m.left).length} people` : convKind === 'group' ? `Group chat · ${others.length + 1} people` : owner && !iAmOwner ? 'Owner' : undefined;

  return (
    <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
      <KeyboardAvoider>
        <Header title={name} subtitle={subtitle} onBack={() => back(inboxHref)} />
        {!thread ? (
          <ActivityIndicator color={C.accent} style={styles.loadingBox} />
        ) : (
          <ScrollView
            ref={scroll}
            style={styles.flex}
            contentContainerStyle={styles.list}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
            keyboardShouldPersistTaps="handled">
            {messages.map((m, i) => (
              <Bubble
                key={m.id}
                m={m}
                mine={m.senderId === me}
                showName={convKind !== 'direct' && m.senderId !== me && messages[i - 1]?.senderId !== m.senderId}
                newDay={i === 0 || dayOf(messages[i - 1].createdAt) !== dayOf(m.createdAt)}
                reads={m.senderId === me && (convKind === 'team' || m.kind === 'alert') ? readBy(m, members) : null}
              />
            ))}
            {messages.length === 0 && <Text style={styles.center}>No messages yet.</Text>}
          </ScrollView>
        )}

        {workerInTeam ? (
          <View style={styles.composer}>
            <Text style={styles.note}>This message went to the team. Replies go privately to {owner?.name ?? 'the owner'}.</Text>
            <Pressable onPress={replyPrivately} accessibilityRole="button" style={styles.replyButton}>
              <Text style={styles.replyText}>Reply to {owner?.name.split(' ')[0] ?? 'the owner'}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.composer}>
            {error && <Text style={styles.error}>{error}</Text>}
            {photos.length > 0 && (
              <ScrollView horizontal contentContainerStyle={styles.thumbs} keyboardShouldPersistTaps="handled">
                {photos.map((p, i) => (
                  <View key={p.uri}>
                    <Image source={{ uri: p.uri }} style={styles.thumb} contentFit="cover" />
                    <Pressable
                      onPress={() => setPhotos((list) => list.filter((_, j) => j !== i))}
                      accessibilityRole="button"
                      accessibilityLabel="Remove photo"
                      hitSlop={6}
                      style={styles.thumbRemove}>
                      <Glyph name={MessageIcons.close} color="#FFFFFF" size={10} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            )}
            {iAmOwner && (
              <Pressable
                onPress={() => setKind((k) => (k === 'alert' ? 'message' : 'alert'))}
                accessibilityRole="switch"
                accessibilityState={{ checked: kind === 'alert' }}
                style={[styles.alertToggle, kind === 'alert' && styles.alertToggleOn]}>
                <Glyph name={MessageIcons.alert} color={kind === 'alert' ? C.warning : C.textSecondary} size={14} />
                <Text style={[styles.alertToggleText, kind === 'alert' && styles.alertToggleTextOn]}>
                  {kind === 'alert' ? 'Sending as an Alert' : 'Send as an Alert'}
                </Text>
              </Pressable>
            )}
            <View style={styles.inputRow}>
              <Pressable onPress={addPhotos} accessibilityRole="button" accessibilityLabel="Add photos" hitSlop={6} style={styles.iconButton}>
                <Glyph name={MessageIcons.camera} color={C.textSecondary} size={20} />
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Message"
                placeholderTextColor={C.textMuted}
                multiline
                maxLength={4000}
                style={styles.input}
                accessibilityLabel="Message"
              />
              <Pressable
                onPress={send}
                disabled={sending || (!text.trim() && !photos.length)}
                accessibilityRole="button"
                accessibilityLabel="Send"
                hitSlop={6}
                style={styles.iconButton}>
                {sending ? (
                  <ActivityIndicator color={C.accent} />
                ) : (
                  <Glyph name={MessageIcons.send} color={text.trim() || photos.length ? C.accent : C.textMuted} size={30} />
                )}
              </Pressable>
            </View>
          </View>
        )}
      </KeyboardAvoider>
    </SafeAreaView>
  );
}

function Bubble({ m, mine, showName, newDay, reads }: { m: Message; mine: boolean; showName: boolean; newDay: boolean; reads: { read: number; total: number } | null }) {
  const alert = m.kind === 'alert';
  return (
    <>
      {newDay && <Text style={styles.day}>{dayOf(m.createdAt)}</Text>}
      <View style={[styles.bubbleRow, mine && styles.bubbleRowMine]}>
        {showName && <Text style={styles.sender}>{m.senderName}</Text>}
        <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther, alert && styles.bubbleAlert]}>
          {alert && (
            <View style={styles.alertLabel}>
              <Glyph name={MessageIcons.alert} color={C.warning} size={13} />
              <Text style={styles.alertLabelText}>ALERT</Text>
            </View>
          )}
          {m.body ? <Text style={[styles.body, mine && !alert && styles.bodyMine]}>{m.body}</Text> : null}
          {m.photos.length > 0 && <PhotoGrid photos={m.photos} mine={mine} />}
        </View>
        <Text style={styles.meta}>
          {timeOf(m.createdAt)}
          {reads && reads.total > 0 ? ` · Read by ${reads.read} of ${reads.total}` : ''}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.background },
  flex: { flex: 1 },
  loadingBox: { flex: 1 },
  center: { color: C.textSecondary, fontSize: 15, textAlign: 'center', padding: Spacing.four },
  list: { padding: Spacing.three, gap: Spacing.two },
  day: { alignSelf: 'center', color: C.textMuted, fontSize: 12, fontWeight: '600', marginVertical: Spacing.two },
  bubbleRow: { alignItems: 'flex-start', gap: 2, maxWidth: '85%' },
  bubbleRowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  sender: { color: C.textSecondary, fontSize: 12, fontWeight: '600', marginLeft: 4 },
  bubble: { borderRadius: Radius.large, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, gap: 4 },
  bubbleMine: { backgroundColor: C.accent },
  bubbleOther: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  bubbleAlert: { backgroundColor: C.warningSoft, borderWidth: 1.5, borderColor: C.warning },
  alertLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  alertLabelText: { color: C.warning, fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  body: { color: C.text, fontSize: 16, lineHeight: 22 },
  bodyMine: { color: C.onAccent },
  meta: { color: C.textMuted, fontSize: 11, marginHorizontal: 4 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, backgroundColor: C.surface, padding: Spacing.two, gap: Spacing.two },
  note: { color: C.textSecondary, fontSize: 14, textAlign: 'center' },
  replyButton: { backgroundColor: C.accent, borderRadius: Radius.medium, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  replyText: { color: C.onAccent, fontSize: 16, fontWeight: '700' },
  error: { color: C.danger, fontSize: 14 },
  thumbs: { gap: Spacing.two, paddingVertical: 2 },
  thumb: { width: 64, height: 64, borderRadius: Radius.medium },
  thumbRemove: { position: 'absolute', top: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  alertToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: Spacing.two, paddingVertical: 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border },
  alertToggleOn: { borderColor: C.warning, backgroundColor: C.warningSoft },
  alertToggleText: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  alertToggleTextOn: { color: C.warning },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.inputBorder,
    backgroundColor: C.background,
    color: C.text,
    fontSize: 16,
    paddingHorizontal: Spacing.three,
    paddingTop: 9,
    paddingBottom: 9,
  },
});
