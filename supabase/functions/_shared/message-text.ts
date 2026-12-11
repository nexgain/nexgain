// The words in a message notification (message-push; tested in src/data/__tests__/messages.test.ts).

/** "Running late, be there at 10" (cut to fit a notification). */
export function previewText(body: string, photos: number) {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text) return text.length > 150 ? `${text.slice(0, 147)}…` : text;
  return photos > 1 ? `Sent ${photos} photos` : 'Sent a photo';
}

/** The notification's title. */
export function titleFor(m: { kind: string; senderName: string; businessName: string; conversationKind: string; conversationTitle: string }) {
  if (m.kind === 'alert') return `Alert from ${m.businessName || m.senderName}`;
  const sender = m.senderName || 'New message';
  if (m.conversationKind === 'direct') return sender;
  return `${sender} in ${m.conversationTitle || (m.conversationKind === 'team' ? 'Team message' : 'Group chat')}`;
}
