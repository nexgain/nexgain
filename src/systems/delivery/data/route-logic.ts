// Routes: putting a driver's stops in a sensible order ("Auto-sort", and
// "Plan my route" after loading the van).
// With map positions: nearest stop next from the start (the driver, or the
// depot), then "2-opt": any two legs that cross are swapped round until the
// route can't get any shorter, so the driver isn't doubling back.
// Stops without a map position are grouped by postcode and suburb, then
// street and house number, and slotted in next to a stop in the same postcode.
import type { Parcel } from './types';

type Point = { lat: number; lng: number };

/** Distance between two points in km (straight line). */
export function distanceKm(a: Point, b: Point): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const hasPoint = (p: Pick<Parcel, 'lat' | 'lng'>): p is Pick<Parcel, 'lat' | 'lng'> & Point => p.lat !== null && p.lng !== null;

/** "12A Smith St" -> { street: "smith st", number: 12 }. */
function streetParts(address: string) {
  const m = address.trim().match(/^(?:unit\s*\w+[,/ ]+)?(\d+)\s*[a-z]?\s+(.*)$/i);
  return m ? { street: m[2].toLowerCase(), number: Number(m[1]) } : { street: address.toLowerCase(), number: 0 };
}

/**
 * Stops in delivery order. Parcels going to the same address stay together
 * (one stop). Returns the parcels with stopOrder set (1, 2, 3...).
 */
export function sortStops<T extends Pick<Parcel, 'id' | 'address' | 'suburb' | 'postcode' | 'lat' | 'lng'>>(parcels: T[], depot: Point | null): (T & { stopOrder: number })[] {
  if (parcels.length === 0) return [];
  const key = (p: T) => `${p.address.trim().toLowerCase()}|${p.suburb.trim().toLowerCase()}`;
  const groups = new Map<string, T[]>();
  for (const p of parcels) groups.set(key(p), [...(groups.get(key(p)) ?? []), p]);
  let stops = [...groups.values()];

  const located = stops.filter((g) => hasPoint(g[0]));
  const unlocated = stops.filter((g) => !hasPoint(g[0]));
  const byAddress = (a: T[], b: T[]) => {
    const x = a[0];
    const y = b[0];
    const sx = streetParts(x.address);
    const sy = streetParts(y.address);
    return (
      x.postcode.localeCompare(y.postcode) ||
      x.suburb.toLowerCase().localeCompare(y.suburb.toLowerCase()) ||
      sx.street.localeCompare(sy.street) ||
      // Odd numbers one side of the street, even the other.
      (sx.number % 2) - (sy.number % 2) ||
      sx.number - sy.number
    );
  };
  if (located.length > 0) {
    const pts = located.map((g) => ({ lat: g[0].lat!, lng: g[0].lng! }));
    const order = bestOrder(pts, depot);
    stops = order.map((i) => located[i]);
    // Stops without a map position go straight after a stop in the same postcode (or at the end).
    for (const g of [...unlocated].sort(byAddress)) {
      const at = stops.map((s) => s[0].postcode).lastIndexOf(g[0].postcode);
      if (g[0].postcode && at >= 0) stops.splice(at + 1, 0, g);
      else stops.push(g);
    }
  } else {
    stops.sort(byAddress);
  }
  return stops.flatMap((g, i) => g.map((p) => ({ ...p, stopOrder: i + 1 })));
}

/**
 * The shortest order found through the points (an open route from start):
 * nearest next, then 2-opt (reverse any stretch that makes it shorter) until
 * nothing improves. Good to within a few % of perfect for a day's run.
 */
export function bestOrder(pts: Point[], start: Point | null): number[] {
  if (pts.length <= 1) return pts.map((_, i) => i);
  // 1. Nearest next.
  const left = pts.map((_, i) => i);
  const order: number[] = [];
  let here = start ?? pts[0];
  while (left.length) {
    let best = 0;
    for (let k = 1; k < left.length; k++) if (distanceKm(here, pts[left[k]]) < distanceKm(here, pts[left[best]])) best = k;
    const [next] = left.splice(best, 1);
    order.push(next);
    here = pts[next];
  }
  // 2. 2-opt: reverse order[i..j] whenever that shortens the route.
  const d = (a: Point, b: Point) => distanceKm(a, b);
  let improved = true;
  let rounds = 0;
  while (improved && rounds++ < 50) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      const before = i === 0 ? start : pts[order[i - 1]];
      for (let j = i + 1; j < order.length; j++) {
        const after = j + 1 < order.length ? pts[order[j + 1]] : null;
        const a = pts[order[i]];
        const b = pts[order[j]];
        const old = (before ? d(before, a) : 0) + (after ? d(b, after) : 0);
        const now = (before ? d(before, b) : 0) + (after ? d(a, after) : 0);
        if (now < old - 1e-9) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return order;
}

/** Total straight-line km for stops in order (from the depot when known). */
export function routeKm(stops: Pick<Parcel, 'lat' | 'lng'>[], depot: Point | null): number | null {
  const pts = stops.filter(hasPoint) as Point[];
  if (pts.length !== stops.length || pts.length === 0) return null;
  let km = 0;
  let here = depot ?? pts[0];
  for (const p of pts) {
    km += distanceKm(here, p);
    here = p;
  }
  return Math.round(km * 10) / 10;
}
