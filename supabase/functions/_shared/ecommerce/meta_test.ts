// deno test supabase/functions/_shared/ecommerce/meta_test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';

import { dailyFrom, parseSignedRequest, purchasesFrom } from './meta.ts';

Deno.test('purchases: omni_purchase first, else pixel + on-Facebook purchases (never both)', () => {
  assertEquals(purchasesFrom([{ action_type: 'omni_purchase', value: '3' }, { action_type: 'offsite_conversion.fb_pixel_purchase', value: '3' }]), 3);
  assertEquals(purchasesFrom([{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '2' }, { action_type: 'onsite_conversion.purchase', value: '1' }, { action_type: 'link_click', value: '40' }]), 3);
  assertEquals(purchasesFrom(undefined), 0);
});

Deno.test('an insights row', () => {
  const r = dailyFrom({ ad_id: '9', ad_name: 'Reel', campaign_id: '1', adset_id: '5', date_start: '2026-12-10', spend: '12.34', impressions: '1000', reach: '800', clicks: '25', actions: [{ action_type: 'omni_purchase', value: '2' }], action_values: [{ action_type: 'omni_purchase', value: '119.90' }] });
  assertEquals(r, { ad: '9', adName: 'Reel', adset: '5', adsetName: '', campaign: '1', campaignName: '', day: '2026-12-10', spend: 12.34, impressions: 1000, reach: 800, clicks: 25, purchases: 2, value: 119.9 });
});

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

Deno.test('data deletion signed_request is checked with the app secret', async () => {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: '42', issued_at: 1 })));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))));
  assertEquals((await parseSignedRequest(`${sig}.${payload}`, 'secret'))?.user_id, '42');
  assert((await parseSignedRequest(`${sig}.${payload}`, 'wrong')) === null);
  assert((await parseSignedRequest('garbage', 'secret')) === null);
});
