// Phone notifications for Messages (new messages, replies and alerts).
//
// After someone logs in, this asks for permission and saves the phone's Expo
// push token (register_push_token). The message-push Edge Function sends the
// notifications; tapping one opens that conversation (usePushNavigation).
//
// Needs a development or store build: Expo Go can't receive push notifications
// on Android (and NexGain doesn't try in Expo Go at all), and the app needs an
// EAS project id (app.json > extra.eas.projectId, added by `eas init`). Until
// then this quietly does nothing: messages still arrive live in the app.
import { useEffect } from 'react';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import { inboxStore, unreadCount } from '@/data/messages';
import { myMessagesHref } from '@/lib/messages-nav';
import { supabase } from '@/lib/supabase';

type NotificationsModule = typeof import('expo-notifications');

/** Push works here (a real build on a phone, not Expo Go or the web). */
const pushAvailable = () => Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

let module: Promise<NotificationsModule> | null = null;
/** expo-notifications, loaded only where push works (so Expo Go shows no warnings). */
function notifications() {
  if (!pushAvailable()) return null;
  if (!module) {
    module = import('expo-notifications').then((N) => {
      // Shown even while the app is open (a banner), with a sound.
      N.setNotificationHandler({
        handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
      });
      return N;
    });
  }
  return module;
}

let myToken: string | null = null;

/** Asks for permission (once) and saves this phone so it gets my notifications. */
export async function registerForPush() {
  const loading = notifications();
  if (!loading) return;
  const N = await loading;
  const projectId = (Constants.expoConfig?.extra?.eas?.projectId as string | undefined) ?? Constants.easConfig?.projectId;
  if (!projectId) return;
  if (Platform.OS === 'android') {
    // Android needs the channel before asking (and before the token).
    await N.setNotificationChannelAsync('messages', {
      name: 'Messages',
      importance: N.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
    });
  }
  let { status } = await N.getPermissionsAsync();
  if (status !== 'granted') status = (await N.requestPermissionsAsync()).status;
  if (status !== 'granted') return;
  const token = (await N.getExpoPushTokenAsync({ projectId })).data;
  myToken = token;
  await supabase.rpc('register_push_token', { p_token: token, p_platform: Platform.OS });
}

/** Logging out: this phone stops getting my notifications. */
export async function unregisterPush() {
  if (!myToken) return;
  const token = myToken;
  myToken = null;
  await supabase.rpc('remove_push_token', { p_token: token });
}

/** The app icon's number matches the unread messages. */
export async function setAppBadge(count: number) {
  const loading = notifications();
  if (!loading) return;
  await (await loading).setBadgeCountAsync(count).catch(() => false);
}

/** Opens the conversation from a tapped notification. */
function openFrom(data: unknown) {
  const id = (data as { conversationId?: unknown } | null)?.conversationId;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return;
  router.push(myMessagesHref(id));
}

/**
 * In the root layout: tapping a notification opens its conversation (also when
 * the tap started the app), and the app icon's badge follows the unread count.
 */
export function usePushNavigation() {
  useEffect(() => {
    const loading = notifications();
    if (!loading) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    loading.then(async (N) => {
      if (cancelled) return;
      const sub = N.addNotificationResponseReceivedListener((response) => {
        // Wait a moment so the signed-in person's business has loaded.
        setTimeout(() => openFrom(response.notification.request.content.data), 300);
      });
      stop = () => sub.remove();
      const last = await N.getLastNotificationResponseAsync();
      if (last && !cancelled) {
        setTimeout(() => openFrom(last.notification.request.content.data), 1200);
        await N.clearLastNotificationResponseAsync().catch(() => {});
      }
    });
    const unsubscribe = inboxStore.subscribe(() => {
      setAppBadge(unreadCount(inboxStore.get())).catch(() => {});
    });
    return () => {
      cancelled = true;
      stop?.();
      unsubscribe();
    };
  }, []);
}
