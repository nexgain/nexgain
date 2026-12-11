import { InboxScreen } from '@/components/messages/inbox-screen';

// More › Messages (owner): every conversation, unread alerts first.
export default function Screen() {
  return <InboxScreen role="owner" />;
}
