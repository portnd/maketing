import { describe, expect, it } from 'vitest';
import { campaignCode, campaignCodeIn, leadsByPersona } from './persona-leads.js';

const ITEM_A = '01938f3e-0000-7000-8000-0123456789ab';
const ITEM_B = '01938f3e-0000-7000-8000-ba9876543210';
const P1 = 'persona-1';
const P2 = 'persona-2';

describe('campaign codes', () => {
  it('takes ct- and the last 12 hex characters of the item id', () => {
    expect(campaignCode(ITEM_A.toUpperCase())).toBe('ct-0123456789ab');
  });

  it('finds a code in a Meta campaign name only as a whole token', () => {
    expect(campaignCodeIn('Boost CT-0123456789AB leads')).toBe('ct-0123456789ab');
    expect(campaignCodeIn('ct-0123456789ab')).toBe('ct-0123456789ab');
    expect(campaignCodeIn('xct-0123456789ab')).toBeUndefined();
    expect(campaignCodeIn('ct-0123456789abc')).toBeUndefined();
    expect(campaignCodeIn('ct-0123 then ct-ba9876543210')).toBe('ct-ba9876543210');
    expect(campaignCodeIn('ct-zzzzzzzzzzzz')).toBeUndefined();
    expect(campaignCodeIn('no code')).toBeUndefined();
  });
});

describe('leadsByPersona', () => {
  const items = [
    { itemId: ITEM_A, personaId: P1, publishedAt: new Date('2026-11-01T03:00:00Z') },
    { itemId: ITEM_B, personaId: P2, publishedAt: new Date('2026-11-20T03:00:00Z') },
  ];

  it('sums GA4 key events and Meta leads inside each item’s 30 days', () => {
    const totals = leadsByPersona(
      items,
      [
        { date: '2026-11-01', campaign: ' CT-0123456789AB ', sessions: 10, keyEvents: 2 },
        { date: '2026-11-30', campaign: 'ct-0123456789ab', sessions: 5, keyEvents: 1 },
        // Day 31: outside the window.
        { date: '2026-12-01', campaign: 'ct-0123456789ab', sessions: 99, keyEvents: 9 },
        { date: '2026-10-31', campaign: 'ct-0123456789ab', sessions: 99, keyEvents: 9 },
        { date: '2026-11-21', campaign: 'ct-unknown', sessions: 99, keyEvents: 9 },
        { date: '2026-11-21', campaign: 'ct-ba9876543210', sessions: 3, keyEvents: 0 },
      ],
      [
        { date: '2026-11-25', campaignName: 'Leads ct-ba9876543210', leads: 4 },
        { date: '2026-11-25', campaignName: 'Leads without code', leads: 7 },
        // After "today": not counted yet.
        { date: '2026-11-27', campaignName: 'Leads ct-ba9876543210', leads: 5 },
      ],
      '2026-11-26',
    );
    expect(totals).toEqual([
      { personaId: P1, items: 1, sessions: 10, keyEvents: 2, metaLeads: 0, leads: 2 },
      { personaId: P2, items: 1, sessions: 3, keyEvents: 0, metaLeads: 4, leads: 4 },
    ]);
  });

  it('counts items per persona even without results', () => {
    expect(
      leadsByPersona(
        [
          ...items,
          {
            itemId: '01938f3e-0000-7000-8000-00000000c0de',
            personaId: P1,
            publishedAt: new Date('2026-11-02T03:00:00Z'),
          },
        ],
        [],
        [],
        '2026-12-01',
      ),
    ).toEqual([
      { personaId: P1, items: 2, sessions: 0, keyEvents: 0, metaLeads: 0, leads: 0 },
      { personaId: P2, items: 1, sessions: 0, keyEvents: 0, metaLeads: 0, leads: 0 },
    ]);
  });
});
