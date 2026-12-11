import { useCallback, useState } from 'react';
import { router, useFocusEffect, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, back, CountBadge, Glyph, Header, MessageIcons } from '@/components/messages/parts';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { conversationName, loadInbox, previewOf, useInbox, whenText, type InboxItem } from '@/data/messages';
import { systemOf } from '@/data/systems';
import { messagesPath, type MessagesRole } from '@/lib/messages-nav';

/**
 * The owner's Messages (More › Messages and the envelope on the dashboard) and
 * a worker's Inbox (the envelope on every tab): unread alerts at the top, then
 * every conversation, newest first.
 */
export function InboxScreen({ role }: { role: MessagesRole }) {
  const system = systemOf(useBusiness());
  // Back with nothing to go back to (e.g. opened from a notification): the home page.
  const homeHref = `${system === 'service' ? '' : `/${system}`}/${role === 'owner' ? 'dashboard' : 'home'}` as Href;
  const inbox = useInbox();
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadInbox().catch(() => {});
    }, []),
  );

  const list = inbox ?? [];
  const alerts = list.filter((c) => c.unreadAlerts > 0);
  const rest = list.filter((c) => c.unreadAlerts === 0);
  const open = (c: InboxItem) => router.push(messagesPath(role, system, c.id) as Href);

  return (
    <SafeAreaView style={styles.page} edges={['top']}>
      <Header
        title={role === 'owner' ? 'Messages' : 'Inbox'}
        onBack={() => back(homeHref)}
        right={
          <Pressable
            onPress={() => router.push(messagesPath(role, system, 'new') as Href)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}>
            <Glyph name={MessageIcons.plus} color={C.onAccent} size={15} />
            <Text style={styles.newText}>New message</Text>
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadInbox().catch(() => {});
              setRefreshing(false);
            }}
          />
        }>
        {inbox === null ? (
          <ActivityIndicator color={C.accent} style={styles.loading} />
        ) : list.length === 0 ? (
          <View style={styles.empty}>
            <Glyph name={MessageIcons.envelope} color={C.textMuted} size={32} />
            <Text style={styles.emptyTitle}>No messages yet</Text>
            <Text style={styles.muted}>
              {role === 'owner'
                ? 'Tap New message to message one worker, a few, or your whole team. Send an Alert for important notices.'
                : 'Tap New message to message the owner or your co-workers.'}
            </Text>
          </View>
        ) : (
          <>
            {alerts.length > 0 && (
              <>
                <Text style={styles.section}>Alerts</Text>
                <View style={[styles.group, styles.alertGroup]}>
                  {alerts.map((c, i) => (
                    <Row key={c.id} c={c} first={i === 0} onPress={() => open(c)} alert />
                  ))}
                </View>
              </>
            )}
            {rest.length > 0 && (
              <>
                {alerts.length > 0 && <Text style={styles.section}>Conversations</Text>}
                <View style={styles.group}>
                  {rest.map((c, i) => (
                    <Row key={c.id} c={c} first={i === 0} onPress={() => open(c)} />
                  ))}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ c, first, onPress, alert }: { c: InboxItem; first: boolean; onPress: () => void; alert?: boolean }) {
  const name = conversationName(c);
  const bold = c.unread > 0;
  const label = c.kind === 'team' ? 'Team message' : c.kind === 'group' ? 'Group chat' : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}${c.unread ? `, ${c.unread} unread` : ''}`}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.pressed]}>
      <Avatar name={name} kind={c.kind} alert={alert || (c.lastKind === 'alert' && bold)} />
      <View style={styles.flex}>
        <View style={styles.rowTop}>
          <Text style={[styles.name, bold && styles.bold]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[styles.time, bold && styles.timeUnread]}>{whenText(c.lastMessageAt)}</Text>
        </View>
        {label && <Text style={styles.kind}>{label}</Text>}
        <View style={styles.rowTop}>
          <Text style={[styles.preview, bold && styles.previewUnread]} numberOfLines={2}>
            {c.lastKind === 'alert' ? '⚠ ' : ''}
            {previewOf(c)}
          </Text>
          <CountBadge count={c.unread} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.background },
  content: { padding: Spacing.three, gap: Spacing.two, paddingBottom: Spacing.six },
  loading: { marginTop: Spacing.five },
  pressed: { opacity: 0.6 },
  flex: { flex: 1, gap: 2 },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.accent,
    borderRadius: Radius.medium,
    paddingHorizontal: Spacing.three,
    minHeight: 40,
  },
  newText: { color: C.onAccent, fontSize: 15, fontWeight: '700' },
  empty: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.six, paddingHorizontal: Spacing.four },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  section: { color: C.textSecondary, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginTop: Spacing.two },
  group: { backgroundColor: C.surface, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three },
  alertGroup: { borderColor: C.warning, backgroundColor: C.warningSoft },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.three },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  name: { flex: 1, color: C.text, fontSize: 16, fontWeight: '600' },
  bold: { fontWeight: '800' },
  kind: { color: C.accent, fontSize: 12, fontWeight: '600' },
  time: { color: C.textMuted, fontSize: 13 },
  timeUnread: { color: C.accent, fontWeight: '700' },
  preview: { flex: 1, color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  previewUnread: { color: C.text, fontWeight: '600' },
});
