import { InboxScreen } from '@/components/messages/inbox-screen';

// Inbox (workers): every conversation, unread alerts first.
export default function Screen() {
  return <InboxScreen role="worker" />;
}
