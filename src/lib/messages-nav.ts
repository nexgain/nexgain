// Where Messages lives in each system, for the owner ("Messages") and for
// workers ("Inbox"):
//   service      /messages            /inbox
//   bookings     /bookings/messages   /bookings/inbox
//   retail, hospitality, leisure, realestate: the same under their own folder.
import type { Href } from 'expo-router';

import { businessStore } from '@/data/business';
import { currentEmployeeStore } from '@/data/current-employee';
import { systemOf, type SystemType } from '@/data/systems';

export type MessagesRole = 'owner' | 'worker';

/** The Messages / Inbox page, or one conversation in it (or "new"). */
export function messagesPath(role: MessagesRole, system: SystemType, conversationId?: string): string {
  const folder = system === 'service' ? '' : `/${system}`;
  const base = `${folder}/${role === 'owner' ? 'messages' : 'inbox'}`;
  return conversationId ? `${base}/${conversationId}` : base;
}

/** The same, for whoever is signed in. */
export function myMessagesHref(conversationId?: string): Href {
  const role: MessagesRole = currentEmployeeStore.get() ? 'worker' : 'owner';
  return messagesPath(role, systemOf(businessStore.get()), conversationId) as Href;
}
