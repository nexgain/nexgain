// Messages: what's shown (types, stores, the unread badge and wording), with
// no database code, so small pieces like the inbox button can use it anywhere.
// Loading and sending are in src/data/messages.ts.
import { createStore } from '@/data/store';

export type ConversationKind = 'direct' | 'group' | 'team';
export type MessageKind = 'message' | 'alert';

export type Member = { userId: string; name: string; isOwner: boolean; left: boolean; lastReadAt: string | null };

export type InboxItem = {
  id: string;
  kind: ConversationKind;
  title: string;
  allTeam: boolean;
  startedByMe: boolean;
  lastMessageAt: string;
  lastBody: string;
  lastKind: MessageKind;
  lastSender: string;
  lastPhoto: boolean;
  unread: number;
  unreadAlerts: number;
  /** Everyone else in it. */
  members: Omit<Member, 'lastReadAt'>[];
};

export type Photo = { path: string; url: string | null; width: number | null; height: number | null };

export type Message = {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string;
  kind: MessageKind;
  body: string;
  createdAt: string;
  photos: Photo[];
};

export type Thread = { members: Member[]; messages: Message[] };

export type Person = { userId: string; name: string; role: string; isOwner: boolean };

/** A photo picked on the phone, shrunk, waiting to be sent. */
export type LocalPhoto = { uri: string; width: number; height: number };

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

export const inboxStore = createStore<InboxItem[] | null>(null);
export const threadsStore = createStore<Record<string, Thread>>({});
export const peopleStore = createStore<Person[] | null>(null);
export const useInbox = () => inboxStore.use();
export const useThreads = () => threadsStore.use();
export const usePeople = () => peopleStore.use();

let myUserId: string | null = null;
export const myMessagingId = () => myUserId;
/** Set when someone logs in (and cleared when they log out). */
export const setMyMessagingId = (id: string | null) => {
  myUserId = id;
};

/** Unread messages across every conversation (the red badge). */
export const unreadCount = (inbox: InboxItem[] | null) => (inbox ?? []).reduce((n, c) => n + c.unread, 0);
export function useUnreadMessages() {
  return unreadCount(useInbox());
}

/** Unread alerts first, then newest first. */
export function sortInbox(list: InboxItem[]) {
  return [...list].sort((a, b) => {
    const alertA = a.unreadAlerts > 0 ? 1 : 0;
    const alertB = b.unreadAlerts > 0 ? 1 : 0;
    if (alertA !== alertB) return alertB - alertA;
    return b.lastMessageAt.localeCompare(a.lastMessageAt);
  });
}

/** "Sam", "Sam, Alex and 2 others", "All team". */
export function conversationName(c: Pick<InboxItem, 'title' | 'members' | 'allTeam'>) {
  if (c.allTeam) return 'All team';
  if (c.title) return c.title;
  const names = c.members.map((m) => (m.left ? `${m.name} (former worker)` : m.name));
  if (names.length <= 1) return names[0] ?? 'Conversation';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} other${names.length - 2 === 1 ? '' : 's'}`;
}

/** The last message, for the list: "Sam: Running late", "📷 Photo". */
export function previewOf(c: InboxItem) {
  const text = c.lastBody.replace(/\s+/g, ' ').trim() || (c.lastPhoto ? '📷 Photo' : '');
  if (!text) return '';
  return c.kind === 'direct' || !c.lastSender ? text : `${c.lastSender.split(' ')[0]}: ${text}`;
}

/** "Read by 6 of 8": the members (not the sender) who've read up to this message. */
export function readBy(message: Pick<Message, 'createdAt' | 'senderId'>, members: Member[]) {
  const others = members.filter((m) => m.userId !== message.senderId && !m.left);
  const read = others.filter((m) => m.lastReadAt && m.lastReadAt >= message.createdAt).length;
  return { read, total: others.length };
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** For the inbox list: "10:42 am", "Yesterday", "Mon", "12 Dec". */
export function whenText(iso: string, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (sameDay(d, now)) return d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'Yesterday';
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString('en-AU', { weekday: 'short' });
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/** Initials for an avatar: "Sam Smith" -> "SS". */
export function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
