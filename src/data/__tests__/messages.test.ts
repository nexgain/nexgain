import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

/* eslint-disable import/first */
import { conversationName, initialsOf, previewOf, readBy, sortInbox, unreadCount, whenText, type InboxItem, type Member } from '@/data/messages';
import { messagesPath } from '@/lib/messages-nav';

import { previewText, titleFor } from '../../../supabase/functions/_shared/message-text';

const item = (over: Partial<InboxItem>): InboxItem => ({
  id: 'c1',
  kind: 'direct',
  title: '',
  allTeam: false,
  startedByMe: false,
  lastMessageAt: '2026-12-10T01:00:00Z',
  lastBody: 'Hi',
  lastKind: 'message',
  lastSender: 'Sam Smith',
  lastPhoto: false,
  unread: 0,
  unreadAlerts: 0,
  members: [{ userId: 'u1', name: 'Sam Smith', isOwner: false, left: false }],
  ...over,
});

describe('the inbox', () => {
  it('puts unread alerts first, then newest first', () => {
    const list = sortInbox([
      item({ id: 'old', lastMessageAt: '2026-12-01T00:00:00Z' }),
      item({ id: 'new', lastMessageAt: '2026-12-09T00:00:00Z' }),
      item({ id: 'alert', lastMessageAt: '2026-11-01T00:00:00Z', unreadAlerts: 1, unread: 1 }),
    ]);
    expect(list.map((c) => c.id)).toEqual(['alert', 'new', 'old']);
  });

  it('adds up the red badge', () => {
    expect(unreadCount([item({ unread: 2 }), item({ unread: 3 })])).toBe(5);
    expect(unreadCount(null)).toBe(0);
  });

  it('names conversations', () => {
    expect(conversationName(item({}))).toBe('Sam Smith');
    expect(conversationName(item({ allTeam: true }))).toBe('All team');
    expect(conversationName(item({ title: 'Crew' }))).toBe('Crew');
    const people = ['Sam', 'Alex', 'Bea', 'Cal'].map((name, i) => ({ userId: `u${i}`, name, isOwner: false, left: false }));
    expect(conversationName(item({ members: people.slice(0, 2) }))).toBe('Sam and Alex');
    expect(conversationName(item({ members: people }))).toBe('Sam, Alex and 2 others');
    expect(conversationName(item({ members: [{ userId: 'u', name: 'Cal', isOwner: false, left: true }] }))).toBe('Cal (former worker)');
  });

  it('previews the last message', () => {
    expect(previewOf(item({}))).toBe('Hi');
    expect(previewOf(item({ kind: 'group', lastBody: 'Lunch?' }))).toBe('Sam: Lunch?');
    expect(previewOf(item({ lastBody: '', lastPhoto: true }))).toBe('📷 Photo');
  });

  it('says when', () => {
    const now = new Date(2026, 11, 10, 15, 0);
    expect(whenText(new Date(2026, 11, 9, 9, 0).toISOString(), now)).toBe('Yesterday');
    expect(whenText(new Date(2026, 10, 2, 9, 0).toISOString(), now)).toMatch(/2 Nov/);
    expect(initialsOf('Sam Smith')).toBe('SS');
    expect(initialsOf('cher')).toBe('C');
  });
});

describe('read receipts', () => {
  it('counts who has read a message (not the sender, not people who left)', () => {
    const at = '2026-12-10T01:00:00Z';
    const members: Member[] = [
      { userId: 'owner', name: 'Owner', isOwner: true, left: false, lastReadAt: at },
      { userId: 'a', name: 'A', isOwner: false, left: false, lastReadAt: '2026-12-10T02:00:00Z' },
      { userId: 'b', name: 'B', isOwner: false, left: false, lastReadAt: '2026-12-09T00:00:00Z' },
      { userId: 'c', name: 'C', isOwner: false, left: false, lastReadAt: null },
      { userId: 'd', name: 'D', isOwner: false, left: true, lastReadAt: '2026-12-11T00:00:00Z' },
    ];
    expect(readBy({ createdAt: at, senderId: 'owner' }, members)).toEqual({ read: 1, total: 3 });
  });
});

describe('where Messages lives', () => {
  it('has a page per system for owners and workers', () => {
    expect(messagesPath('owner', 'service')).toBe('/messages');
    expect(messagesPath('worker', 'service', 'abc')).toBe('/inbox/abc');
    expect(messagesPath('owner', 'bookings', 'new')).toBe('/bookings/messages/new');
    expect(messagesPath('worker', 'realestate')).toBe('/realestate/inbox');
  });
});

describe('notifications', () => {
  it('says "Alert from <business>" for alerts, and who sent a message', () => {
    const base = { kind: 'message', senderName: 'Sam Smith', businessName: 'Shine Cafe', conversationKind: 'direct', conversationTitle: '' };
    expect(titleFor({ ...base, kind: 'alert' })).toBe('Alert from Shine Cafe');
    expect(titleFor(base)).toBe('Sam Smith');
    expect(titleFor({ ...base, conversationKind: 'group', conversationTitle: 'Crew' })).toBe('Sam Smith in Crew');
    expect(titleFor({ ...base, conversationKind: 'team' })).toBe('Sam Smith in Team message');
  });
  it('shortens the text, and describes photos', () => {
    expect(previewText('  Running   late ', 0)).toBe('Running late');
    expect(previewText('', 1)).toBe('Sent a photo');
    expect(previewText('', 3)).toBe('Sent 3 photos');
    expect(previewText('x'.repeat(200), 0)).toHaveLength(148);
  });
});
