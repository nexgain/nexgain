// NexGain E-commerce part 5: customers, inbox, reviews, marketing. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { discountProblem, fillSavedReply, isUnanswered, lifetimeValue, newGiftCode, ratingsByProduct, replyStats, type Conversation } from '../data/customers';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('customers', () => {
  it('works out lifetime value per year', () => {
    const now = new Date('2026-12-16T00:00:00Z').getTime();
    expect(lifetimeValue({ totalSpent: 600, ordersCount: 4, firstOrderAt: '2024-12-16T00:00:00Z', lastOrderAt: '2026-11-01T00:00:00Z' }, now)).toEqual({ value: 600, perYear: 300 });
    expect(lifetimeValue({ totalSpent: 0, ordersCount: 0, firstOrderAt: null, lastOrderAt: null }, now)).toEqual({ value: 0, perYear: 0 });
  });
});

describe('customer inbox', () => {
  const c = (over: Partial<Conversation>): Conversation => ({ id: 'c', channel: 'email', customerId: null, customerName: '', customerHandle: '', subject: '', status: 'open', assignedTo: null, orderId: null, unread: false, lastMessageAt: '', lastInboundAt: null, lastOutboundAt: null, firstResponseSeconds: null, ...over });
  it('knows who is waiting for a reply', () => {
    expect(isUnanswered(c({ lastInboundAt: '2026-12-16T10:00:00Z' }))).toBe(true);
    expect(isUnanswered(c({ lastInboundAt: '2026-12-16T10:00:00Z', lastOutboundAt: '2026-12-16T11:00:00Z' }))).toBe(false);
    expect(isUnanswered(c({ lastInboundAt: '2026-12-16T10:00:00Z', status: 'closed' }))).toBe(false);
  });
  it('averages first reply times', () => {
    expect(replyStats([c({ firstResponseSeconds: 600 }), c({ firstResponseSeconds: 1800 }), c({ lastInboundAt: '2026-12-16T10:00:00Z' })])).toEqual({ waiting: 1, averageFirstReplyMinutes: 20 });
  });
  it('fills saved replies', () => {
    expect(fillSavedReply('Hi {first_name}, {order_number} is {status}: {tracking}', { firstName: 'Jo', orderNumber: '#1001', status: 'shipped', tracking: 'AP1', returnsPage: '' })).toBe('Hi Jo, #1001 is shipped: AP1');
    expect(fillSavedReply('Hi {first_name}', { firstName: '', orderNumber: '', status: '', tracking: '', returnsPage: '' })).toBe('Hi there');
  });
});

describe('reviews and marketing', () => {
  it('averages ratings per product, lowest first', () => {
    expect(ratingsByProduct([{ productId: 'a', rating: 5 }, { productId: 'a', rating: 4 }, { productId: 'b', rating: 2 }, { productId: null, rating: 1 }])).toEqual([
      { productId: 'b', average: 2, count: 1 },
      { productId: 'a', average: 4.5, count: 2 },
    ]);
  });
  it('checks discount codes', () => {
    const d = { code: 'SPRING15', title: '', kind: 'percent' as const, value: 15, startsAt: '2026-12-01', endsAt: null, usageLimit: null, oncePerCustomer: false, minSubtotal: null, channelId: null, active: true };
    expect(discountProblem(d)).toBeNull();
    expect(discountProblem({ ...d, code: 'no spaces' })).toMatch(/letters/);
    expect(discountProblem({ ...d, value: 150 })).toMatch(/percent/);
    expect(discountProblem({ ...d, endsAt: '2026-11-01' })).toMatch(/before the start/);
  });
  it('makes gift card codes without look-alike letters', () => {
    const code = newGiftCode();
    expect(code).toMatch(/^GIFT-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });
});
