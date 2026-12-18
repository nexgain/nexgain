// NexGain E-commerce (System 8), prompt 1: sign-up answers, routing, the
// dashboard numbers and order filters. FAKE businesses and orders only.
import { describe, expect, it, jest } from '@jest/globals';

import { SALES_OPTIONS, salesOptionsFor, salesSystemOf } from '@/data/sales-connections';
import { homeFor, systemOf, toSystemType, usesSharedScreens } from '@/data/systems';
import { isEmployeePath, systemPath, withoutSystemPrefix } from '@/lib/nav';
import { messagesPath } from '@/lib/messages-nav';

import { ecommerceStepErrors } from '../components/signup/step-ecommerce';
import { channelName, cleanEcCategories, ECOMMERCE_TYPES, findEcommerceType, presetEcCategories, SELLING_CHANNELS, suggestedFulfilment } from '../constants/ecommerce-types';
import { EC_SECTIONS } from '../constants/sections';
import { dashboardFrom, EMPTY_DASHBOARD, isLate, periodRange } from '../data/ecommerce';
import { quickChecks } from '../screens/home-screen';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('which system opens', () => {
  const fakeStore = { systemType: 'ecommerce' as const };
  it('opens NexGain E-commerce for the owner and their staff', () => {
    expect(toSystemType('ecommerce')).toBe('ecommerce');
    expect(systemOf(fakeStore)).toBe('ecommerce');
    expect(homeFor('owner', fakeStore)).toBe('/ecommerce/dashboard');
    expect(homeFor('employee', fakeStore)).toBe('/ecommerce/home');
    expect(usesSharedScreens('ecommerce')).toBe(true);
  });
  it('leaves the other systems where they were', () => {
    expect(homeFor('owner', { systemType: 'retail' })).toBe('/retail/dashboard');
    expect(homeFor('owner', { systemType: 'realestate' })).toBe('/realestate/dashboard');
    expect(homeFor('owner', {})).toBe('/dashboard');
    expect(toSystemType('something else')).toBe('service');
  });
});

describe('links stay inside the e-commerce system', () => {
  it('puts shared screens under /ecommerce', () => {
    expect(systemPath('/transactions', 'ecommerce')).toBe('/ecommerce/transactions');
    expect(systemPath('/employees', 'ecommerce')).toBe('/ecommerce/employees');
    expect(systemPath('/ai-assistant?ask=hi', 'ecommerce')).toBe('/ecommerce/ai?ask=hi');
    expect(systemPath('/ecommerce/orders', 'ecommerce')).toBe('/ecommerce/orders');
    expect(systemPath('/owner-login', 'ecommerce')).toBe('/owner-login');
  });
  it('never opens quotes, jobs or invoices (an online store has none)', () => {
    expect(systemPath('/invoices/[id]', 'ecommerce')).toBe('/ecommerce/dashboard');
    expect(systemPath('/jobs', 'ecommerce')).toBe('/ecommerce/dashboard');
  });
  it('knows the staff pages and the menu matching', () => {
    expect(isEmployeePath('/ecommerce/payslips')).toBe(true);
    expect(withoutSystemPrefix('/ecommerce/orders')).toBe('/orders');
    expect(messagesPath('owner', 'ecommerce')).toBe('/ecommerce/messages');
    expect(messagesPath('worker', 'ecommerce', 'c1')).toBe('/ecommerce/inbox/c1');
  });
});

describe('sign-up', () => {
  it('has the 15 business types, each with its own preset categories', () => {
    expect(ECOMMERCE_TYPES).toHaveLength(15);
    expect(new Set(ECOMMERCE_TYPES.map((t) => t.id)).size).toBe(15);
    expect(presetEcCategories('beauty').map((c) => c.name)).toContain('Skincare');
    expect(presetEcCategories('pet').map((c) => c.name)).not.toContain('Skincare');
    expect(findEcommerceType('other')?.other).toBe(true);
  });
  it('lists every place they can sell, and names manual orders', () => {
    expect(SELLING_CHANNELS.map((c) => c.id)).toEqual(
      expect.arrayContaining(['shopify', 'woocommerce', 'wix', 'squarespace', 'bigcommerce', 'etsy', 'ebay', 'amazon_au', 'meta_shop', 'tiktok_shop', 'own_website', 'markets', 'other']),
    );
    expect(channelName('amazon_au')).toBe('Amazon AU');
    expect(channelName('manual')).toBe('Manual / phone');
  });
  it('suggests a sensible way to fulfil orders', () => {
    expect(suggestedFulfilment('dropshipping')).toEqual(['dropshipping']);
    expect(suggestedFulfilment('digital')).toEqual(['digital']);
    expect(suggestedFulfilment('fashion')).toEqual(['own_stock']);
  });
  it('cleans categories: trimmed, no blanks or repeats', () => {
    expect(cleanEcCategories([{ name: ' Tops ' }, { name: '' }, { name: 'tops' }, { name: 'Dresses' }])).toEqual(['Tops', 'Dresses']);
  });
  it('asks every question before moving on', () => {
    const blank = { ecChannels: [], ecFulfilment: [], ecHasStaff: null, ecContractors: null, ecInPerson: null, ecCategories: [] };
    expect(Object.keys(ecommerceStepErrors(blank)).sort()).toEqual(['categories', 'channels', 'contractors', 'fulfilment', 'inPerson', 'staff']);
    const done = { ecChannels: ['shopify'], ecFulfilment: ['own_stock'], ecHasStaff: false, ecContractors: false, ecInPerson: false, ecCategories: [{ key: 'a', name: 'Tops' }] };
    expect(ecommerceStepErrors(done)).toEqual({});
  });
});

describe('dashboard', () => {
  // Sunday 13 December 2026, midday in Brisbane.
  const now = new Date('2026-12-13T02:00:00Z');
  it('works out today, this week (from Monday) and this month', () => {
    expect(periodRange('today', now)).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(periodRange('week', now)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(periodRange('month', now)).toEqual({ from: '2026-12-01', to: '2026-12-13' });
  });
  it('reads the database totals safely', () => {
    expect(dashboardFrom(null)).toEqual(EMPTY_DASHBOARD);
    const d = dashboardFrom({ orders: 3, revenue: '150.50', profit: 40, averageOrder: 50.17, units: 5, costsKnown: true, toShip: 2, late: 1 });
    expect(d).toMatchObject({ orders: 3, revenue: 150.5, profit: 40, units: 5, costsKnown: true, toShip: 2, late: 1, lowStock: 0 });
  });
  it('gives simple checks until the AI has looked', () => {
    expect(quickChecks(EMPTY_DASHBOARD)).toEqual(['Add your products so NexGain can track stock and work out real profit.']);
    const checks = quickChecks({ ...EMPTY_DASHBOARD, products: 4, orders: 2, late: 1, lowStock: 3 });
    expect(checks[0]).toMatch(/1 order is late/);
    expect(checks[1]).toMatch(/3 items are low/);
    expect(checks[2]).toMatch(/what each product costs/);
  });
  it('counts an order as late only while it still has to go out', () => {
    expect(isLate({ status: 'unfulfilled', shipBy: '2026-12-10' }, '2026-12-13')).toBe(true);
    expect(isLate({ status: 'on_hold', shipBy: '2026-12-10' }, '2026-12-13')).toBe(true);
    expect(isLate({ status: 'shipped', shipBy: '2026-12-10' }, '2026-12-13')).toBe(false);
    expect(isLate({ status: 'packed', shipBy: '2026-12-13' }, '2026-12-13')).toBe(false);
    expect(isLate({ status: 'unfulfilled', shipBy: null }, '2026-12-13')).toBe(false);
  });
});

describe('navigation is complete', () => {
  it('has a real page (not a placeholder) for every More item', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs') as typeof import('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path') as typeof import('path');
    for (const id of ['customers', 'suppliers', 'shipping', 'marketing', 'ads', 'customer-inbox', 'reviews', 'content', 'analytics', 'profit', 'payouts', 'cash-flow', 'calendar', 'tasks', 'events', 'wholesale', 'subscriptions', 'documents']) {
      expect(EC_SECTIONS[id as keyof typeof EC_SECTIONS]?.title).toBeTruthy();
      const route = fs.readFileSync(path.join(__dirname, '../../../app/ecommerce/(owner)', `${id}.tsx`), 'utf8');
      expect(route).not.toMatch(/EcSectionScreen/);
    }
  });
});

describe('card machines at markets', () => {
  it('offers Square, Stripe, Tyro and Lightspeed (Tyro in Australia only)', () => {
    expect(salesSystemOf('ecommerce')).toBe('ecommerce');
    expect(SALES_OPTIONS.ecommerce.map((o) => o.source)).toEqual(['square', 'stripe', 'tyro', 'lightspeed']);
    expect(salesOptionsFor('ecommerce', 'GB').map((o) => o.source)).toEqual(['square', 'stripe', 'lightspeed']);
  });
});
