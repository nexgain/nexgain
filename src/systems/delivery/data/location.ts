// Where the driver is (expo-location, foreground only): at clock in / out, and
// every few minutes while they're clocked in with the app open (the owner's
// live map). If they say no to location, everything still works without it.
import * as Location from 'expo-location';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { saveParcelPosition, saveStopOrder, sendLocation } from './delivery';
import { routeKm, sortStops } from './route-logic';
import type { Parcel } from './types';

export type Here = { lat: number; lng: number; accuracy: number | null };

/** The phone's position now, or null (no permission, or it took too long). */
export async function getHere(): Promise<Here | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 200 });
    const pos =
      last ??
      (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
      ]));
    return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null } : null;
  } catch {
    return null;
  }
}

/** While `shiftId` is an open shift: sends a position every ~3 minutes or 300 m (app open only). */
export function useShiftTracking(shiftId: string | null) {
  useEffect(() => {
    if (!shiftId) return;
    let sub: Location.LocationSubscription | null = null;
    let stopped = false;
    let lastSent = 0;
    async function start() {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted || stopped) return;
        sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 180_000, distanceInterval: 300 }, (pos) => {
          const now = Date.now();
          if (now - lastSent < 60_000) return;
          lastSent = now;
          sendLocation(shiftId!, { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null }).catch(() => {});
        });
        if (stopped) sub.remove();
      } catch {
        // Location isn't available (e.g. web without permission): carry on without it.
      }
    }
    start();
    // Stop while the app is in the background (foreground tracking only), start again when it's back.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !sub) start();
      if (state !== 'active' && sub) {
        sub.remove();
        sub = null;
      }
    });
    return () => {
      stopped = true;
      sub?.remove();
      appState.remove();
    };
  }, [shiftId]);
}

/**
 * "Plan my route" (after loading the van): finds each stop on the map (the
 * phone's maps look the address up; once found it's saved), then puts the
 * driver's stops still to go in the shortest order from where they are now
 * (or the depot), and saves it. Today then shows the stops in that order.
 */
export async function planMyRoute(
  stops: Parcel[],
  depot: { lat: number; lng: number } | null,
  onProgress?: (text: string) => void,
): Promise<{ stops: number; located: number; kmBefore: number | null; kmAfter: number | null; error: string | null }> {
  const todo = stops.filter((p) => p.status === 'loaded' || p.status === 'out');
  if (todo.length === 0) return { stops: 0, located: 0, kmBefore: null, kmAfter: null, error: 'There’s nothing on board to plan. Scan your parcels first.' };
  // 1. Map positions for addresses we haven't found yet (one look-up per address).
  const withPos = todo.map((p) => ({ ...p }));
  const missing = [...new Map(withPos.filter((p) => p.lat === null && p.address).map((p) => [`${p.address}|${p.suburb}`, p])).values()];
  let n = 0;
  for (const p of missing.slice(0, 150)) {
    onProgress?.(`Finding addresses on the map… ${++n} of ${Math.min(missing.length, 150)}`);
    try {
      const res = await Location.geocodeAsync([p.address, p.suburb, p.postcode, 'Australia'].filter(Boolean).join(', '));
      if (res[0]) {
        const ids = withPos.filter((x) => x.address === p.address && x.suburb === p.suburb);
        for (const x of ids) {
          x.lat = res[0].latitude;
          x.lng = res[0].longitude;
        }
        await saveParcelPosition(ids.map((x) => x.id), res[0].latitude, res[0].longitude);
      }
    } catch {
      // This phone can't look addresses up (or the address wasn't found): it's sorted by postcode instead.
    }
  }
  // 2. Start from the driver (or the depot), shortest order, save it.
  onProgress?.('Working out the shortest route…');
  const here = await getHere();
  const start = here ? { lat: here.lat, lng: here.lng } : depot;
  const before = [...withPos].sort((a, b) => (a.stopOrder ?? 9999) - (b.stopOrder ?? 9999));
  const planned = sortStops(withPos, start);
  const err = await saveStopOrder(planned.map((p) => ({ id: p.id, stopOrder: p.stopOrder })));
  const kmOf = (list: Parcel[]) => {
    const pts = list.filter((p) => p.lat !== null);
    return pts.length === list.length ? routeKm(pts, start) : null;
  };
  return { stops: new Set(planned.map((p) => p.stopOrder)).size, located: withPos.filter((p) => p.lat !== null).length, kmBefore: kmOf(before), kmAfter: kmOf(planned), error: err };
}
