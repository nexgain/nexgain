// NexGain Delivery & Logistics: the changes the AI Assistant can offer, made
// only when the owner taps Yes on the card (the AI on the server never saves
// anything). Saved with the app's own functions and the owner's own login, so
// Row Level Security keeps it to their business.
import type { ActionCard } from '@/data/ai-chat';

import { approveShifts, updateParcels } from './delivery';

const ids = (v: unknown) => (typeof v === 'string' ? v.split(',').filter(Boolean) : []);

/** Makes the change. Returns what to tell the owner, or throws with a plain-English reason. */
export async function performDeliveryAction(action: ActionCard): Promise<string> {
  const p = action.payload;
  switch (action.kind) {
    case 'dl_assign_parcels': {
      const list = ids(p.parcel_ids);
      const err = await updateParcels(list, { employeeId: String(p.driver_id) });
      if (err) throw new Error(err);
      return `Done! ${list.length} parcel${list.length === 1 ? '' : 's'} given to ${p.driver_name}. They’ll see them when they scan or open Today.`;
    }
    case 'dl_approve_shifts': {
      const list = ids(p.shift_ids);
      const err = await approveShifts(list);
      if (err) throw new Error(err);
      return `Done! ${list.length} shift${list.length === 1 ? '' : 's'} approved. Employee hours are ready for payroll.`;
    }
    case 'dl_rebook_failed': {
      const list = ids(p.parcel_ids);
      const err = await updateParcels(list, { status: 'arrived', dueOn: String(p.to_day) });
      if (err) throw new Error(err);
      return `Done! ${list.length} parcel${list.length === 1 ? '' : 's'} re-booked for ${p.to_day}.`;
    }
    default:
      throw new Error('I can’t make that change from here.');
  }
}
