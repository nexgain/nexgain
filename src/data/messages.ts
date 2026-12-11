// Messages / team inbox, in all six systems (owner and workers).
//
// Who can message, inside one business only:
//   owner  -> one worker, several workers (a team message), or "All team"
//   worker -> the owner, one co-worker, or a group of co-workers
// A team message only has the owner posting: a worker's reply goes privately
// to the owner (a one-to-one chat). Alerts are owner-only messages that stand
// out and stay at the top of the inbox until read.
//
// Everything is checked again by the database (supabase/migrations/
// 20261228000000_messages.sql): this file only shows and sends. Messages
// arrive live (Supabase Realtime) and phones are notified by the message-push
// Edge Function (src/lib/push.ts).
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Alert, Platform } from 'react-native';

import { functionError } from '@/data/connected-accounts';
import {
  inboxStore,
  peopleStore,
  setMyMessagingId,
  sortInbox,
  threadsStore,
  type ConversationKind,
  type InboxItem,
  type LocalPhoto,
  type Message,
  type MessageKind,
  type Thread,
} from '@/data/messages-store';
import { supabase } from '@/lib/supabase';

export * from '@/data/messages-store';

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

type InboxRow = {
  conversation_id: string;
  kind: ConversationKind;
  title: string | null;
  all_team: boolean;
  created_by_me: boolean | null;
  last_message_at: string;
  last_body: string | null;
  last_kind: MessageKind | null;
  last_sender: string | null;
  last_photo: boolean | null;
  unread: number | null;
  unread_alerts: number | null;
  members: { userId: string; name: string; isOwner: boolean; left: boolean }[] | null;
};

export function fromInboxRow(r: InboxRow): InboxItem {
  return {
    id: r.conversation_id,
    kind: r.kind,
    title: r.title ?? '',
    allTeam: !!r.all_team,
    startedByMe: !!r.created_by_me,
    lastMessageAt: r.last_message_at,
    lastBody: r.last_body ?? '',
    lastKind: r.last_kind === 'alert' ? 'alert' : 'message',
    lastSender: r.last_sender ?? '',
    lastPhoto: !!r.last_photo,
    unread: Number(r.unread ?? 0),
    unreadAlerts: Number(r.unread_alerts ?? 0),
    members: (r.members ?? []).map((m) => ({ userId: m.userId, name: m.name, isOwner: !!m.isOwner, left: !!m.left })),
  };
}

/** My conversations (nothing until the messages database file has been run). */
export async function loadInbox() {
  const { data, error } = await supabase.rpc('my_inbox');
  if (error) return;
  inboxStore.set(sortInbox(((data ?? []) as InboxRow[]).map(fromInboxRow)));
}

/** The people I can message (the owner first). */
export async function loadPeople() {
  const { data, error } = await supabase.rpc('message_people');
  if (error) return null;
  const list = ((data ?? []) as { user_id: string; name: string; role: string; is_owner: boolean }[]).map((p) => ({
    userId: p.user_id,
    name: p.name,
    role: p.role,
    isOwner: p.is_owner,
  }));
  peopleStore.set(list);
  return list;
}

type MessageRow = { id: string; conversation_id: string; sender_id: string | null; sender_name: string; kind: MessageKind; body: string; created_at: string };
type PhotoRow = { message_id: string; path: string; width: number | null; height: number | null; sort: number };

const PHOTO_LINK_SECONDS = 60 * 60;

/** Short-lived links to the photos (the bucket is private). */
async function withPhotos(rows: MessageRow[]): Promise<Message[]> {
  const ids = rows.map((r) => r.id);
  let photos: PhotoRow[] = [];
  if (ids.length) {
    const { data } = await supabase.from('message_attachments').select('message_id, path, width, height, sort').in('message_id', ids).order('sort');
    photos = (data ?? []) as PhotoRow[];
  }
  const links = new Map<string, string>();
  if (photos.length) {
    const { data } = await supabase.storage.from('message-images').createSignedUrls(
      photos.map((p) => p.path),
      PHOTO_LINK_SECONDS,
    );
    for (const d of data ?? []) if (d.path && d.signedUrl) links.set(d.path, d.signedUrl);
  }
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    senderId: r.sender_id,
    senderName: r.sender_name,
    kind: r.kind,
    body: r.body,
    createdAt: r.created_at,
    photos: photos.filter((p) => p.message_id === r.id).map((p) => ({ path: p.path, url: links.get(p.path) ?? null, width: p.width, height: p.height })),
  }));
}

const THREAD_SIZE = 200;

/** One conversation: its members (with what they've read) and its latest messages, oldest first. */
export async function loadThread(conversationId: string) {
  const [members, messages] = await Promise.all([
    supabase.from('conversation_members').select('user_id, display_name, is_owner, left_at, last_read_at').eq('conversation_id', conversationId),
    supabase.from('messages').select('id, conversation_id, sender_id, sender_name, kind, body, created_at').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(THREAD_SIZE),
  ]);
  if (members.error || messages.error) return null;
  const thread: Thread = {
    members: (members.data ?? []).map((m) => ({
      userId: m.user_id,
      name: m.display_name,
      isOwner: m.is_owner,
      left: !!m.left_at,
      lastReadAt: m.last_read_at,
    })),
    messages: (await withPhotos(((messages.data ?? []) as MessageRow[]).reverse())),
  };
  threadsStore.set((all) => ({ ...all, [conversationId]: thread }));
  return thread;
}

/** Marks a conversation read (the badge goes down straight away). */
export async function markRead(conversationId: string) {
  inboxStore.set((list) => (list ? list.map((c) => (c.id === conversationId ? { ...c, unread: 0, unreadAlerts: 0 } : c)) : list));
  await supabase.rpc('mark_conversation_read', { p_conversation: conversationId });
}

// ---------------------------------------------------------------------------
// Live: new messages and read receipts
// ---------------------------------------------------------------------------

let inboxTimer: ReturnType<typeof setTimeout> | null = null;
/** Reloads the inbox once after a burst of changes. */
function reloadInboxSoon() {
  if (inboxTimer) clearTimeout(inboxTimer);
  inboxTimer = setTimeout(() => {
    inboxTimer = null;
    loadInbox().catch(() => {});
  }, 300);
}

/** Listens for new messages and read receipts in my conversations. Returns a function that stops listening. */
export function subscribeToMessages(userId: string) {
  setMyMessagingId(userId);
  const channel = supabase
    .channel(`messages-${userId}`)
    // Row Level Security only sends messages from conversations I'm in.
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async (payload) => {
      const row = payload.new as MessageRow;
      if (threadsStore.get()[row.conversation_id]) {
        // The photos are saved with the message, so they're there by now.
        const [message] = await withPhotos([row]);
        threadsStore.set((all) => {
          const t = all[row.conversation_id];
          if (!t || t.messages.some((m) => m.id === message.id)) return all;
          return { ...all, [row.conversation_id]: { ...t, messages: [...t.messages, message] } };
        });
      }
      reloadInboxSoon();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, (payload) => {
      if (payload.eventType === 'DELETE') return reloadInboxSoon();
      const m = payload.new as { conversation_id: string; user_id: string; last_read_at: string | null; left_at: string | null };
      threadsStore.set((all) => {
        const t = all[m.conversation_id];
        if (!t) return all;
        return {
          ...all,
          [m.conversation_id]: { ...t, members: t.members.map((x) => (x.userId === m.user_id ? { ...x, lastReadAt: m.last_read_at, left: !!m.left_at } : x)) },
        };
      });
      // Someone added me, or I left: my list changes.
      if (m.user_id === userId && payload.eventType === 'INSERT') reloadInboxSoon();
    })
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

export function clearMessages() {
  setMyMessagingId(null);
  inboxStore.set(null);
  threadsStore.set({});
  peopleStore.set(null);
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

const LONG_EDGE = 1600;
const MAX_PHOTOS = 10;

/** Shrinks a photo (at most 1600 pixels on the long side, JPEG) so it sends quickly. */
async function shrink(uri: string): Promise<LocalPhoto> {
  const image = await ImageManipulator.manipulate(uri, { maxWidth: LONG_EDGE, maxHeight: LONG_EDGE }).renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

/** Take a photo or choose some from the library (images only). Returns [] if cancelled. */
export async function pickPhotos(source: 'camera' | 'library', room = MAX_PHOTOS): Promise<LocalPhoto[]> {
  if (room <= 0) return [];
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('Camera access is turned off. Turn it on in Settings, or choose a photo instead.');
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
    return result.canceled ? [] : [await shrink(result.assets[0].uri)];
  }
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: room });
  if (result.canceled) return [];
  return Promise.all(result.assets.filter((a) => !a.type || a.type === 'image').slice(0, room).map((a) => shrink(a.uri)));
}

/** Asks: Take Photo or Choose Photos. (Web: straight to the file picker.) */
export function choosePhotoSource(): Promise<'camera' | 'library' | null> {
  if (Platform.OS === 'web') return Promise.resolve('library');
  return new Promise((resolve) =>
    Alert.alert(
      'Add photos',
      undefined,
      [
        { text: 'Take Photo', onPress: () => resolve('camera') },
        { text: 'Choose Photos', onPress: () => resolve('library') },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    ),
  );
}

const randomName = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.jpg`;

/** Uploads the photos to my folder (<business>/<me>/...) and returns what the database needs. */
async function uploadPhotos(businessId: string, photos: LocalPhoto[]) {
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) throw new Error('Please log in again.');
  return Promise.all(
    photos.map(async (p) => {
      const path = `${businessId}/${userId}/${randomName()}`;
      const body = await (await fetch(p.uri)).arrayBuffer();
      const { error } = await supabase.storage.from('message-images').upload(path, body, { contentType: 'image/jpeg' });
      if (error) throw new Error('A photo couldn’t be uploaded. Check your connection and try again.');
      return { path, width: p.width, height: p.height };
    }),
  );
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export type SendResult = { ok: true; conversationId: string } | { ok: false; message: string };

const failure = (error: { code?: string; message?: string } | null, fallback: string) =>
  error?.code === 'P0001' && error.message ? error.message : fallback;

/** Tells the other members' phones (quietly; the message is already sent). */
function notifyPhones(messageId: string) {
  supabase.functions
    .invoke('message-push', { body: { messageId } })
    .then(async ({ error }) => {
      if (error) console.warn('message-push:', (await functionError(error, '')).message);
    })
    .catch(() => {});
}

/**
 * A new message to one person (their one-to-one chat carries on), several
 * people, or the whole team (owner only).
 */
export async function startConversation(input: {
  businessId: string;
  to: string[];
  allTeam: boolean;
  kind: MessageKind;
  body: string;
  photos: LocalPhoto[];
  title?: string;
}): Promise<SendResult> {
  try {
    const uploaded = await uploadPhotos(input.businessId, input.photos);
    const { data, error } = await supabase.rpc('start_conversation', {
      p_to: input.to,
      p_all_team: input.allTeam,
      p_kind: input.kind,
      p_body: input.body,
      p_photos: uploaded,
      p_title: input.title ?? '',
    });
    if (error || !data) return { ok: false, message: failure(error, 'Couldn’t send that. Please try again.') };
    const r = data as { conversationId: string; messageId: string };
    notifyPhones(r.messageId);
    await loadInbox().catch(() => {});
    return { ok: true, conversationId: r.conversationId };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Couldn’t send that. Please try again.' };
  }
}

/** A reply in a conversation. */
export async function sendMessage(input: { businessId: string; conversationId: string; kind: MessageKind; body: string; photos: LocalPhoto[] }): Promise<SendResult> {
  try {
    const uploaded = await uploadPhotos(input.businessId, input.photos);
    const { data, error } = await supabase.rpc('send_message', {
      p_conversation: input.conversationId,
      p_kind: input.kind,
      p_body: input.body,
      p_photos: uploaded,
    });
    if (error || !data) return { ok: false, message: failure(error, 'Couldn’t send that. Please try again.') };
    notifyPhones(data as string);
    // Shows straight away (the live update may take a moment).
    await loadThread(input.conversationId).catch(() => {});
    return { ok: true, conversationId: input.conversationId };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Couldn’t send that. Please try again.' };
  }
}

export { MAX_PHOTOS };

