import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

/* eslint-disable import/first */
import { searchClients } from '@/data/clients';
import { ruleProblem, newRule } from '@/data/follow-ups';
import { customerKeyOf } from '@/systems/bookings/data/customers';

import { buildFollowUp, DEFAULT_FOLLOW_UP_MESSAGE, timeSince } from '../../../supabase/functions/_shared/follow-up-message';

const fillIns = {
  clientName: 'Sam Smith',
  businessName: 'Shine Pressure Washing',
  businessPhone: '0400 000 000',
  businessEmail: 'hello@shine.com.au',
  timeZone: 'Australia/Brisbane',
  today: new Date('2026-12-05T00:00:00Z'),
  unsubscribeUrl: 'https://nexgain.github.io/nexgain/unsubscribe/?t=abc',
};

describe('follow-up reminder emails', () => {
  it('fills in the client, service, time since, offer and end date', () => {
    const { subject, body } = buildFollowUp(
      {
        subject: 'Time for your next {service}?',
        message: "Hi {client_name}, it's been {time_since_job} since we did your {service}. Book by {offer_ends} for {discount}!",
        service: 'Pressure washing',
        waitAmount: 1,
        waitUnit: 'years',
        discount: '10% off',
        offerDays: 14,
      },
      fillIns,
    );
    expect(subject).toBe('Time for your next pressure washing?');
    expect(body).toContain("Hi Sam, it's been 1 year since we did your pressure washing. Book by Saturday 19 December for 10% off!");
  });

  it('drops the offer wording when there is no offer or end date (never "for !")', () => {
    const { body } = buildFollowUp(
      { subject: '', message: DEFAULT_FOLLOW_UP_MESSAGE, service: 'Gutter clean', waitAmount: 6, waitUnit: 'months', discount: '', offerDays: null },
      fillIns,
    );
    expect(body).toContain("It's been 6 months since we did your gutter clean. Book with us!");
    expect(body).not.toMatch(/\{|\bfor !|by !/);
  });

  it('always ends with who it is from and an unsubscribe link (Spam Act)', () => {
    const { body } = buildFollowUp({ ...newRule('Window cleaning'), waitAmount: 3 }, fillIns);
    expect(body).toContain('Shine Pressure Washing\nPhone: 0400 000 000\nEmail: hello@shine.com.au');
    expect(body).toContain('Unsubscribe (you won’t get any more): https://nexgain.github.io/nexgain/unsubscribe/?t=abc'.replace('’', "'"));
  });

  it('says how long ago', () => {
    expect(timeSince(1, 'years')).toBe('1 year');
    expect(timeSince(6, 'months')).toBe('6 months');
    expect(timeSince(2, 'weeks')).toBe('2 weeks');
  });

  it('checks a rule before saving', () => {
    expect(ruleProblem(newRule(''))).toBe('Choose the service this reminder is for.');
    expect(ruleProblem({ ...newRule('Pressure washing'), discount: '' })).toMatch(/\{discount\}/);
    expect(ruleProblem(newRule('Pressure washing'))).toBeNull();
  });
});

describe('finding people', () => {
  const people = [
    { name: 'Sam Smith', email: 'sam@example.com', phone: '0412 345 678' },
    { name: 'Alex Jones', email: 'alex@mail.com', phone: '+61 400 111 222' },
  ];
  it('searches by name, email or phone (however the number was typed)', () => {
    expect(searchClients(people, 'sam').map((p) => p.name)).toEqual(['Sam Smith']);
    expect(searchClients(people, 'MAIL.COM').map((p) => p.name)).toEqual(['Alex Jones']);
    expect(searchClients(people, '0412345678').map((p) => p.name)).toEqual(['Sam Smith']);
    expect(searchClients(people, '400 111').map((p) => p.name)).toEqual(['Alex Jones']);
    expect(searchClients(people, '')).toHaveLength(2);
  });
  it('groups booking customers by email, then mobile, then name (like the database)', () => {
    expect(customerKeyOf({ customerEmail: ' Sam@Example.com ', customerPhone: '', customerName: 'Sam' })).toBe('sam@example.com');
    expect(customerKeyOf({ customerEmail: '', customerPhone: '+61 412 345 678', customerName: 'Sam' })).toBe('0412345678');
    expect(customerKeyOf({ customerEmail: '', customerPhone: '', customerName: ' Sam ' })).toBe('name:sam');
  });
});
