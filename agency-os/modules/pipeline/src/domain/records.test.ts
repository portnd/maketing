/** ICP, accounts and contacts: what a person or a chat may record. */
import { describe, expect, it } from 'vitest';
import { validateAccountChanges, validateNewAccount, type NewAccountInput } from './account.js';
import { ensureReachable, optOut, validateNewContact, type Contact } from './contact.js';
import { DEFAULT_STAGE_PROBABILITIES } from './deal.js';
import { DEFAULT_SETTINGS, validatePipelineSettings } from './icp.js';
import type { AccountId, BrandId, ContactId } from './ids.js';

describe('validatePipelineSettings', () => {
  it('trims and deduplicates labels, orders size bands and defaults the probabilities', () => {
    expect(
      validatePipelineSettings({
        industries: [' Technology ', 'technology', 'ธนาคาร'],
        sizeBands: ['1001_5000', '201_500', '201_500'],
        regions: ['กรุงเทพมหานคร'],
        roles: ['HR Director', 'Head of People'],
        notes: '  องค์กรที่มีโปรแกรม wellbeing  ',
      }),
    ).toEqual({
      ok: true,
      value: {
        icp: {
          industries: ['Technology', 'ธนาคาร'],
          sizeBands: ['201_500', '1001_5000'],
          regions: ['กรุงเทพมหานคร'],
          roles: ['HR Director', 'Head of People'],
          notes: 'องค์กรที่มีโปรแกรม wellbeing',
        },
        stageProbabilities: DEFAULT_STAGE_PROBABILITIES,
      },
    });
  });

  it('keeps given probabilities and an empty ICP equals the defaults', () => {
    const probabilities = { lead: 5, contacted: 15, proposal_sent: 40, negotiating: 60 };
    expect(
      validatePipelineSettings({
        industries: [],
        sizeBands: [],
        regions: [],
        roles: [],
        stageProbabilities: probabilities,
      }),
    ).toEqual({ ok: true, value: { ...DEFAULT_SETTINGS, stageProbabilities: probabilities } });
  });

  it.each([
    [{ industries: [' '] }, 'industries'],
    [{ regions: ['x'.repeat(101)] }, 'regions'],
    [{ roles: Array.from({ length: 21 }, (_, i) => `role ${String(i)}`) }, 'roles'],
    [{ sizeBands: ['huge'] }, 'sizeBands'],
    [{ notes: 'x'.repeat(2_001) }, 'notes'],
    [
      { stageProbabilities: { lead: 50, contacted: 10, proposal_sent: 50, negotiating: 70 } },
      'contacted',
    ],
  ])('refuses %o (%s)', (overrides, field) => {
    expect(
      validatePipelineSettings({
        industries: [],
        sizeBands: [],
        regions: [],
        roles: [],
        ...overrides,
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED', details: { field } } });
  });
});

const account = (overrides: Partial<NewAccountInput> = {}): NewAccountInput => ({
  name: 'Siam Tech Co., Ltd.',
  source: 'public_website',
  ...overrides,
});

describe('validateNewAccount', () => {
  it('normalises the website and keeps fit score with its reason', () => {
    expect(
      validateNewAccount(
        account({
          website: ' https://Example.co.th ',
          industry: 'Technology',
          sizeBand: '201_500',
          region: 'Bangkok',
          fitScore: 82,
          fitReason: 'มีโปรแกรม wellbeing ประจำปี',
          sourceNote: 'https://example.co.th/careers',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        name: 'Siam Tech Co., Ltd.',
        website: 'https://example.co.th/',
        industry: 'Technology',
        sizeBand: '201_500',
        region: 'Bangkok',
        fitScore: 82,
        fitReason: 'มีโปรแกรม wellbeing ประจำปี',
        source: 'public_website',
        sourceNote: 'https://example.co.th/careers',
      },
    });
  });

  it('leaves optional fields empty', () => {
    expect(validateNewAccount(account({ sizeBand: '' }))).toMatchObject({
      ok: true,
      value: { website: null, sizeBand: null, fitScore: null, fitReason: null, sourceNote: null },
    });
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ website: 'http://example.com' }, 'website'],
    [{ website: 'not a url' }, 'website'],
    [{ website: 'https://bad host.com' }, 'website'],
    [{ website: `https://example.com/${'a'.repeat(2_048)}` }, 'website'],
    [{ industry: 'x'.repeat(101) }, 'industry'],
    [{ sizeBand: 'tiny' }, 'sizeBand'],
    [{ region: 'x'.repeat(101) }, 'region'],
    [{ fitScore: 80 }, 'fitReason'],
    [{ fitReason: 'great' }, 'fitScore'],
    [{ fitScore: 101, fitReason: 'r' }, 'fitScore'],
    [{ fitScore: 50.5, fitReason: 'r' }, 'fitScore'],
    [{ fitScore: 50, fitReason: 'x'.repeat(1_001) }, 'fitReason'],
    [{ source: 'scraped' }, 'source'],
    [{ source: 'other' }, 'sourceNote'],
    [{ sourceNote: 'x'.repeat(501) }, 'sourceNote'],
  ])('refuses %o (%s)', (overrides, field) => {
    expect(validateNewAccount(account(overrides))).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('accepts other with a note', () => {
    expect(
      validateNewAccount(account({ source: 'other', sourceNote: 'งานสัมมนา HR' })),
    ).toMatchObject({ ok: true, value: { source: 'other', sourceNote: 'งานสัมมนา HR' } });
  });
});

describe('validateAccountChanges', () => {
  it('validates each field sent and clears with null', () => {
    expect(
      validateAccountChanges({
        name: ' New name ',
        website: null,
        industry: null,
        sizeBand: null,
        region: 'Chiang Mai',
        fit: { score: 40, reason: 'เล็กเกินไป' },
        status: 'engaged',
      }),
    ).toEqual({
      ok: true,
      value: {
        name: 'New name',
        website: null,
        industry: null,
        sizeBand: null,
        region: 'Chiang Mai',
        fitScore: 40,
        fitReason: 'เล็กเกินไป',
        status: 'engaged',
      },
    });
    expect(validateAccountChanges({ fit: { score: null, reason: null } })).toEqual({
      ok: true,
      value: { fitScore: null, fitReason: null },
    });
    expect(validateAccountChanges({ website: 'https://a.example', sizeBand: '11_50' })).toEqual({
      ok: true,
      value: { website: 'https://a.example/', sizeBand: '11_50' },
    });
  });

  it.each([
    [{}, 'body'],
    [{ name: ' ' }, 'name'],
    [{ website: 'ftp://x.example' }, 'website'],
    [{ industry: 'x'.repeat(101) }, 'industry'],
    [{ sizeBand: 'x' }, 'sizeBand'],
    [{ region: 'x'.repeat(101) }, 'region'],
    [{ fit: { score: 10, reason: null } }, 'fitReason'],
    [{ status: 'archived' }, 'status'],
  ])('refuses %o (%s)', (input, field) => {
    expect(validateAccountChanges(input)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('contacts', () => {
  it('lower-cases the email, keeps the phone as typed and records the source', () => {
    expect(
      validateNewContact({
        fullName: ' คุณสมหญิง ใจดี ',
        role: 'HR Director',
        email: ' Somying@Example.co.th ',
        phone: '+66 2 123 4567',
        source: 'event',
        sourceNote: 'HR Summit 2026',
      }),
    ).toEqual({
      ok: true,
      value: {
        fullName: 'คุณสมหญิง ใจดี',
        role: 'HR Director',
        email: 'somying@example.co.th',
        phone: '+66 2 123 4567',
        source: 'event',
        sourceNote: 'HR Summit 2026',
      },
    });
  });

  it('needs neither email nor phone', () => {
    expect(validateNewContact({ fullName: 'A', source: 'referral', email: ' ' })).toMatchObject({
      ok: true,
      value: { role: null, email: null, phone: null },
    });
  });

  it.each([
    [{ fullName: '' }, 'fullName'],
    [{ role: 'x'.repeat(201) }, 'role'],
    [{ email: 'no-at-sign' }, 'email'],
    [{ email: 'a@b' }, 'email'],
    [{ email: 'a b@example.com' }, 'email'],
    [{ email: `${'a'.repeat(250)}@example.com` }, 'email'],
    [{ phone: 'call me' }, 'phone'],
    [{ phone: '12345' }, 'phone'],
    [{ phone: `+${'1'.repeat(33)}` }, 'phone'],
    [{ source: 'scraped' }, 'source'],
  ])('refuses %o (%s)', (overrides, field) => {
    expect(validateNewContact({ fullName: 'A', source: 'referral', ...overrides })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  const contact: Contact = {
    id: '01938f3e-0000-7000-8000-0000000000c1' as ContactId,
    brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
    accountId: '01938f3e-0000-7000-8000-0000000000a1' as AccountId,
    fullName: 'A',
    role: null,
    email: null,
    phone: null,
    source: 'referral',
    sourceNote: null,
    optedOut: false,
    optedOutAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
  };

  it('opts out once and keeps the first time', () => {
    const first = new Date('2026-12-02T00:00:00Z');
    const out = optOut(contact, first);
    expect(out).toMatchObject({ optedOut: true, optedOutAt: first, updatedAt: first });
    expect(optOut(out, new Date('2026-12-03T00:00:00Z'))).toBe(out);
  });

  it('refuses outreach to an opted-out contact only', () => {
    expect(ensureReachable(contact)).toEqual({ ok: true, value: undefined });
    expect(ensureReachable({ optedOut: true })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'contact_opted_out' } },
    });
  });
});
