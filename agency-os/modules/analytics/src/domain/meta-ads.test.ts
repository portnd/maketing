import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isMetaAdAccount, parseMetaAdsPage } from './meta-ads.js';

const fixture = JSON.parse(
  readFileSync(new URL('../../test/fixtures/meta-ads-insights.json', import.meta.url), 'utf8'),
) as { data: Record<string, unknown>[]; paging: unknown };

const withRow = (overrides: Record<string, unknown>) => ({
  data: [{ ...fixture.data[0], ...overrides }],
});

describe('Meta ad accounts', () => {
  it.each([
    ['act_123', true],
    ['act_12345678901234567890', true],
    ['123', false],
    ['act_', false],
    ['act_12a', false],
    [' act_1', false],
  ])('%j is an ad account: %s', (value, expected) => {
    expect(isMetaAdAccount(value)).toBe(expected);
  });
});

describe('parseMetaAdsPage', () => {
  it('maps the documented response, counting leads and purchases once, money in minor units', () => {
    expect(parseMetaAdsPage(fixture)).toEqual({
      ok: true,
      page: {
        after: 'MQZDZD',
        facts: [
          {
            date: '2026-11-20',
            campaignId: '120210000000000001',
            campaignName: 'Sound bath กรุงเทพ - Leads',
            impressions: 15_420,
            clicks: 312,
            spendMinor: 125_075,
            currency: 'THB',
            leads: 14,
            purchases: 0,
            purchaseValueMinor: 0,
          },
          {
            date: '2026-11-20',
            campaignId: '120210000000000002',
            campaignName: 'Corporate wellness - Conversions',
            impressions: 8_100,
            clicks: 95,
            spendMinor: 98_000,
            currency: 'THB',
            leads: 0,
            purchases: 3,
            purchaseValueMinor: 1_050_050,
          },
        ],
      },
    });
  });

  it('ends on the last page (no next link) and accepts a page with no rows', () => {
    expect(parseMetaAdsPage({ data: [] })).toEqual({
      ok: true,
      page: { facts: [], after: undefined },
    });
    const last = { ...fixture, paging: { cursors: { after: 'X' } } };
    expect(
      parseMetaAdsPage(last).ok &&
        (parseMetaAdsPage(last) as { page: { after?: string } }).page.after,
    ).toBeUndefined();
  });

  it('counts a missing clicks field as none', () => {
    const parsed = parseMetaAdsPage(withRow({ clicks: undefined }));
    expect(parsed.ok && parsed.page.facts[0]?.clicks).toBe(0);
  });

  it.each([
    ['not an object', 'nope', 'body is outside the contract'],
    ['a row that is not one day', withRow({ date_stop: '2026-11-21' }), 'is not one day'],
    [
      'an impossible date',
      withRow({ date_start: '2026-02-30', date_stop: '2026-02-30' }),
      'is not one day',
    ],
    ['a fractional impression count', withRow({ impressions: '1.5' }), 'outside the contract'],
    ['an unreadable spend', withRow({ spend: 'n/a' }), 'unreadable amount'],
    ['a negative spend', withRow({ spend: '-5' }), 'unreadable amount'],
    ['a bad campaign id', withRow({ campaign_id: 'abc' }), 'outside the contract'],
    ['a lowercase currency', withRow({ account_currency: 'thb' }), 'outside the contract'],
    [
      'an unreadable lead count',
      withRow({ actions: [{ action_type: 'lead', value: 'many' }] }),
      'unreadable amount',
    ],
    [
      'a fractional lead count',
      withRow({ actions: [{ action_type: 'lead', value: '1.5' }] }),
      'unreadable amount',
    ],
  ])('rejects %s', (_case, body, reason) => {
    const parsed = parseMetaAdsPage(body);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.reason).toContain(reason);
  });
});
