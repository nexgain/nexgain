// Links for the shared leave screens, in whichever system the business uses.
// NexGain Bookings and Retail keep their screens under /bookings and /retail;
// System 1, Hospitality and Entertainment & Leisure use the plain paths (the
// router in src/lib/nav.ts adds /hospitality or /leisure for the venues).
import { businessStore } from '@/data/business';
import { systemOf } from '@/data/systems';

export function systemLink(path: string) {
  const system = systemOf(businessStore.get());
  return system === 'bookings' || system === 'retail' ? `/${system}${path}` : path;
}
