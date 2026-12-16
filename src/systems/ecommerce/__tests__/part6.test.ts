// NexGain E-commerce part 6: Meta ads sums (view-only). FAKE numbers only.
import { describe, expect, it, jest } from '@jest/globals';

import { adAdvice, adRange, adsManagerUrl, realProfit, totals, type AdRow } from '../data/ads';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-web-browser', () => ({}));

describe('ad totals', () => {
  it('works out CTR, cost per click, ROAS and cost per purchase', () => {
    const t = totals([
      { spend: 60, impressions: 4000, reach: 3000, clicks: 80, purchases: 3, value: 240 },
      { spend: 40, impressions: 1000, reach: 900, clicks: 20, purchases: 2, value: 160 },
    ]);
    expect(t).toMatchObject({ spend: 100, clicks: 100, ctr: 2, cpc: 1, roas: 4, costPerPurchase: 20, purchases: 5, value: 400 });
    expect(totals([])).toMatchObject({ ctr: 0, cpc: 0, roas: 0, costPerPurchase: 0 });
  });
  it('real profit uses the product’s profit per sale, else the average order', () => {
    const unit = new Map([['candle', 18.5]]);
    expect(realProfit({ spend: 50, purchases: 4 }, 'candle', unit, 10)).toBe(24);
    expect(realProfit({ spend: 50, purchases: 4 }, 'mug', unit, 10)).toBe(-10);
    expect(realProfit({ spend: 50, purchases: 4 }, null, unit, 10)).toBe(-10);
  });
});

describe('date ranges', () => {
  it('knows today, last 7 days and this month', () => {
    expect(adRange('today', null, '2026-12-16')).toEqual({ from: '2026-12-16', to: '2026-12-16' });
    expect(adRange('yesterday', null, '2026-12-16')).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(adRange('7d', null, '2026-12-16')).toEqual({ from: '2026-12-10', to: '2026-12-16' });
    expect(adRange('month', null, '2026-12-16')).toEqual({ from: '2026-12-01', to: '2026-12-16' });
    expect(adRange('custom', { from: '2026-11-01', to: '2026-11-30' }, '2026-12-16')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('advice (never a change to the ad)', () => {
  const row = (over: Partial<AdRow>) => ({ id: '1', accountId: 'a', externalId: Math.random().toString(), campaign: 'c', adset: 's', name: 'Ad', status: 'ACTIVE', thumbnail: '', title: '', body: '', productId: null, spend: 0, impressions: 0, reach: 0, clicks: 0, purchases: 0, value: 0, ctr: 0, cpc: 0, roas: 0, costPerPurchase: 0, profit: 0, ...over }) as AdRow;
  it('points out losing, winning and no-sale ads', () => {
    const a = adAdvice([row({ name: 'Loser', spend: 80, profit: -40, purchases: 1 }), row({ name: 'Winner', spend: 50, profit: 120, purchases: 9 }), row({ name: 'Silent', spend: 35, purchases: 0, profit: -35 })]);
    expect(a.map((x) => x.tone)).toEqual(['bad', 'bad', 'good', 'warn']);
    expect(a.every((x) => !/paused it|changed/i.test(x.text) || /Ads Manager/.test(x.text))).toBe(true);
  });
  it('links to Ads Manager for changes', () => {
    expect(adsManagerUrl('act_123')).toBe('https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=123');
  });
});
