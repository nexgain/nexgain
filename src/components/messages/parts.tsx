// Shared pieces of the Messages / Inbox screens (owner and worker, all systems):
// the page header, the inbox button with its red badge, avatars and the
// full-screen photo viewer.
import { useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { initialsOf, useUnreadMessages, type Photo } from '@/data/messages-store';

export type IconName = SymbolViewProps['name'];
export const icon = (ios: string, android: string): IconName => ({ ios, android, web: android }) as IconName;

export const MessageIcons = {
  envelope: icon('envelope.fill', 'mail'),
  back: icon('chevron.left', 'chevron_left'),
  chevron: icon('chevron.right', 'chevron_right'),
  alert: icon('megaphone.fill', 'campaign'),
  team: icon('person.3.fill', 'groups'),
  group: icon('person.2.fill', 'group'),
  camera: icon('camera.fill', 'photo_camera'),
  send: icon('arrow.up.circle.fill', 'send'),
  close: icon('xmark', 'close'),
  plus: icon('square.and.pencil', 'edit_square'),
  check: icon('checkmark.circle.fill', 'check_circle'),
  circle: icon('circle', 'radio_button_unchecked'),
  read: icon('checkmark', 'done_all'),
};

export function Glyph({ name, color, size = 18 }: { name: IconName; color: string; size?: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

/** Goes back, or to `fallback` when there's nothing to go back to (e.g. opened from a notification). */
export function back(fallback: Href) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/** "<" Title  [right] */
export function Header({ title, subtitle, onBack, right }: { title: string; subtitle?: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <View style={styles.header}>
      {onBack && (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={styles.backButton}>
          <Glyph name={MessageIcons.back} color={C.text} size={16} />
        </Pressable>
      )}
      <View style={styles.flex}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** A red count ("9+" above 9). */
export function CountBadge({ count, style }: { count: number; style?: object }) {
  if (count <= 0) return null;
  return (
    <View style={[styles.badge, style]}>
      <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
    </View>
  );
}

/**
 * The envelope at the top right of the owner's dashboard and every worker tab:
 * a red badge with the unread count; opens Messages / Inbox.
 */
export function InboxButton() {
  const unread = useUnreadMessages();
  return (
    <Pressable
      // (Loaded on tap, so this button stays light enough to sit on every screen.)
      onPress={() => import('@/lib/messages-nav').then(({ myMessagesHref }) => router.push(myMessagesHref()))}
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? `Messages, ${unread} unread` : 'Messages'}
      hitSlop={8}
      style={({ pressed }) => [styles.inboxButton, pressed && styles.pressed]}>
      <Glyph name={MessageIcons.envelope} color={C.text} size={18} />
      <CountBadge count={unread} style={styles.inboxBadge} />
    </Pressable>
  );
}

export function Avatar({ name, kind, alert }: { name: string; kind?: 'direct' | 'group' | 'team'; alert?: boolean }) {
  const glyph = alert ? MessageIcons.alert : kind === 'team' ? MessageIcons.team : kind === 'group' ? MessageIcons.group : null;
  return (
    <View style={[styles.avatar, alert && styles.avatarAlert]}>
      {glyph ? <Glyph name={glyph} color={alert ? C.warning : C.accent} size={18} /> : <Text style={styles.avatarText}>{initialsOf(name)}</Text>}
    </View>
  );
}

/** Photos in a message: tap one to see them full screen. */
export function PhotoGrid({ photos, mine }: { photos: Photo[]; mine: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const size = photos.length === 1 ? 220 : 108;
  return (
    <>
      <View style={[styles.photoGrid, mine && styles.photoGridMine]}>
        {photos.map((p, i) => (
          <Pressable key={p.path} onPress={() => setOpen(i)} accessibilityRole="imagebutton" accessibilityLabel="Open photo">
            {p.url ? (
              <Image source={{ uri: p.url }} style={{ width: size, height: size, borderRadius: Radius.medium }} contentFit="cover" />
            ) : (
              <View style={[styles.photoMissing, { width: size, height: size }]}>
                <Text style={styles.subtitle}>Photo unavailable</Text>
              </View>
            )}
          </Pressable>
        ))}
      </View>
      <PhotoViewer photos={photos} start={open} onClose={() => setOpen(null)} />
    </>
  );
}

function PhotoViewer({ photos, start, onClose }: { photos: Photo[]; start: number | null; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  return (
    <Modal visible={start !== null} animationType="fade" onRequestClose={onClose} transparent={false}>
      <SafeAreaView style={styles.viewer}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} style={styles.viewerClose}>
          <Glyph name={MessageIcons.close} color="#FFFFFF" size={20} />
        </Pressable>
        <ScrollView horizontal pagingEnabled contentOffset={{ x: (start ?? 0) * width, y: 0 }} showsHorizontalScrollIndicator={false}>
          {photos.map((p) => (
            <View key={p.path} style={{ width, height: height - 120, justifyContent: 'center' }}>
              {p.url ? <Image source={{ uri: p.url }} style={{ width, height: height - 120 }} contentFit="contain" /> : null}
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  backButton: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surfaceRaised },
  title: { color: C.text, fontSize: 22, fontWeight: '700' },
  subtitle: { color: C.textSecondary, fontSize: 13 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: C.danger, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  inboxButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  inboxBadge: { position: 'absolute', top: -4, right: -6 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  avatarAlert: { backgroundColor: C.warningSoft },
  avatarText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  photoGridMine: { justifyContent: 'flex-end' },
  photoMissing: { borderRadius: Radius.medium, backgroundColor: C.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: '#000000' },
  viewerClose: { alignSelf: 'flex-end', margin: Spacing.three, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.15)' },
});
