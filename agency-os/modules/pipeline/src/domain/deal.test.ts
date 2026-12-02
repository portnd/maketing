import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyDealChanges,
  canMoveStage,
  DEAL_STAGES,
  DEFAULT_STAGE_PROBABILITIES,
  isOpenStage,
  moveDealStage,
  OPEN_STAGES,
  STAGE_TRANSITIONS,
  stageProbability,
  validateDealChanges,
  validateNewDeal,
  validateStageProbabilities,
  type Deal,
  type DealStage,
} from './deal.js';
import type { AccountId, BrandId, DealId } from './ids.js';

const T0 = new Date('2026-12-01T03:00:00Z');
const T1 = new Date('2026-12-02T03:00:00Z');
const ACCOUNT = '01938f3e-0000-7000-8000-0000000000a1' as AccountId;

const deal = (overrides: Partial<Deal> = {}): Deal => ({
  id: '01938f3e-0000-7000-8000-0000000000d1' as DealId,
  brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
  accountId: ACCOUNT,
  title: 'Wellbeing workshop Q1',
  offerText: null,
  offerName: null,
  valueMinor: 4_500_000,
  currency: 'THB',
  stage: 'lead',
  expectedCloseDate: null,
  lostReason: null,
  lostNote: null,
  stageChangedAt: T0,
  createdAt: T0,
  updatedAt: T0,
  ...overrides,
});

describe('stage machine', () => {
  it('lists every stage in the transition table and lets no terminal stage move', () => {
    expect(Object.keys(STAGE_TRANSITIONS).sort()).toEqual([...DEAL_STAGES].sort());
    expect(STAGE_TRANSITIONS.won).toEqual([]);
    expect(STAGE_TRANSITIONS.lost).toEqual([]);
  });

  it('allows the documented moves and nothing else', () => {
    const allowed = DEAL_STAGES.flatMap((from) =>
      DEAL_STAGES.filter((to) => canMoveStage(from, to)).map((to) => `${from}→${to}`),
    );
    expect(allowed.sort()).toEqual(
      [
        'lead→contacted',
        'lead→lost',
        'contacted→proposal_sent',
        'contacted→lead',
        'contacted→lost',
        'proposal_sent→negotiating',
        'proposal_sent→won',
        'proposal_sent→lost',
        'negotiating→proposal_sent',
        'negotiating→won',
        'negotiating→lost',
      ].sort(),
    );
  });

  it('never stays in place', () => {
    for (const stage of DEAL_STAGES) expect(canMoveStage(stage, stage)).toBe(false);
  });

  it('property: every walk from lead that reaches won passed proposal_sent', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(10), { maxLength: 30 }), (choices) => {
        let stage: DealStage = 'lead';
        let sawProposal = false;
        let wonWithoutProposal = false;
        for (const choice of choices) {
          const options: readonly DealStage[] = STAGE_TRANSITIONS[stage];
          if (options.length === 0) break;
          stage = options[choice % options.length] ?? stage;
          if (stage === 'proposal_sent') sawProposal = true;
          if (stage === 'won' && !sawProposal) wonWithoutProposal = true;
        }
        expect(wonWithoutProposal).toBe(false);
      }),
    );
  });

  it('property: won and lost are absorbing for any requested move', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<DealStage>('won', 'lost'),
        fc.constantFrom(...DEAL_STAGES),
        (from, to) => {
          const moved = moveDealStage(
            deal({ stage: from }),
            { stage: to, ...(to === 'lost' && { lostReason: 'timing' }) },
            T1,
          );
          expect(moved).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
        },
      ),
    );
  });

  it('knows which stages are open', () => {
    expect(DEAL_STAGES.filter(isOpenStage)).toEqual([...OPEN_STAGES]);
  });
});

describe('moveDealStage', () => {
  it('moves forward and stamps the time of the move', () => {
    expect(moveDealStage(deal(), { stage: 'contacted' }, T1)).toEqual({
      ok: true,
      value: deal({ stage: 'contacted', stageChangedAt: T1, updatedAt: T1 }),
    });
  });

  it('closes as lost with a reason and a trimmed note', () => {
    const moved = moveDealStage(
      deal({ stage: 'negotiating' }),
      { stage: 'lost', lostReason: 'no_budget', lostNote: '  งบปีนี้หมดแล้ว  ' },
      T1,
    );
    expect(moved).toMatchObject({
      ok: true,
      value: { stage: 'lost', lostReason: 'no_budget', lostNote: 'งบปีนี้หมดแล้ว' },
    });
  });

  it.each([
    [{ stage: 'closed' }, 'stage'],
    [{ stage: 'lost' }, 'lostReason'],
    [{ stage: 'lost', lostReason: 'bored' }, 'lostReason'],
    [{ stage: 'lost', lostReason: 'other', lostNote: 'ก'.repeat(1_001) }, 'lostNote'],
    [{ stage: 'contacted', lostReason: 'timing' }, 'lostReason'],
    [{ stage: 'contacted', lostNote: 'x' }, 'lostReason'],
  ])('refuses %o as invalid (%s)', (input, field) => {
    expect(moveDealStage(deal(), input, T1)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('refuses skipping from lead straight to won', () => {
    expect(moveDealStage(deal(), { stage: 'won' }, T1)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { from: 'lead', to: 'won' } },
    });
  });
});

describe('stage probabilities', () => {
  it('fixes won at 100 and lost at 0 and reads open stages from the settings', () => {
    expect(stageProbability('won', DEFAULT_STAGE_PROBABILITIES)).toBe(100);
    expect(stageProbability('lost', DEFAULT_STAGE_PROBABILITIES)).toBe(0);
    expect(stageProbability('proposal_sent', DEFAULT_STAGE_PROBABILITIES)).toBe(50);
  });

  it('accepts whole percents that never fall', () => {
    expect(
      validateStageProbabilities({ lead: 5, contacted: 5, proposal_sent: 40, negotiating: 100 }),
    ).toEqual({ ok: true, value: { lead: 5, contacted: 5, proposal_sent: 40, negotiating: 100 } });
    expect(validateStageProbabilities(DEFAULT_STAGE_PROBABILITIES)).toMatchObject({ ok: true });
  });

  it.each([
    [{ lead: 10, contacted: 20, proposal_sent: 50 }, 'negotiating'],
    [{ lead: -1, contacted: 20, proposal_sent: 50, negotiating: 70 }, 'lead'],
    [{ lead: 10, contacted: 101, proposal_sent: 50, negotiating: 70 }, 'contacted'],
    [{ lead: 10, contacted: 20, proposal_sent: 50.5, negotiating: 70 }, 'proposal_sent'],
    [{ lead: 10, contacted: '20', proposal_sent: 50, negotiating: 70 }, 'contacted'],
    [{ lead: 30, contacted: 20, proposal_sent: 50, negotiating: 70 }, 'contacted'],
  ])('refuses %o (%s)', (input, field) => {
    expect(validateStageProbabilities(input)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('validateNewDeal', () => {
  it('trims text, defaults the currency to THB and keeps a real date', () => {
    expect(
      validateNewDeal({
        accountId: ACCOUNT,
        title: '  Workshop ประจำปี  ',
        offerText: ' Sound bath 90 นาที ',
        offerName: 'Corporate workshop',
        valueMinor: 12_000_000,
        expectedCloseDate: '2027-03-31',
      }),
    ).toEqual({
      ok: true,
      value: {
        accountId: ACCOUNT,
        title: 'Workshop ประจำปี',
        offerText: 'Sound bath 90 นาที',
        offerName: 'Corporate workshop',
        valueMinor: 12_000_000,
        currency: 'THB',
        expectedCloseDate: '2027-03-31',
      },
    });
  });

  it('turns blank optional text into none', () => {
    expect(
      validateNewDeal({
        accountId: ACCOUNT,
        title: 't',
        offerText: ' ',
        offerName: '',
        valueMinor: 0,
        currency: 'USD',
        expectedCloseDate: ' ',
      }),
    ).toMatchObject({
      ok: true,
      value: { offerText: null, offerName: null, currency: 'USD', expectedCloseDate: null },
    });
  });

  it.each([
    [{ title: ' ' }, 'title'],
    [{ title: 'ก'.repeat(201) }, 'title'],
    [{ offerText: 'x'.repeat(2_001) }, 'offerText'],
    [{ offerName: 'x'.repeat(201) }, 'offerName'],
    [{ valueMinor: -1 }, 'valueMinor'],
    [{ valueMinor: 1.5 }, 'valueMinor'],
    [{ valueMinor: 1_000_000_000_001 }, 'valueMinor'],
    [{ currency: 'thb' }, 'currency'],
    [{ expectedCloseDate: '2027-02-30' }, 'expectedCloseDate'],
    [{ expectedCloseDate: '31/03/2027' }, 'expectedCloseDate'],
  ])('refuses %o (%s)', (overrides, field) => {
    expect(
      validateNewDeal({ accountId: ACCOUNT, title: 'Deal', valueMinor: 100, ...overrides }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED', details: { field } } });
  });
});

describe('deal changes', () => {
  it('validates only what is sent and clears with null', () => {
    expect(
      validateDealChanges({
        title: ' New ',
        offerText: null,
        offerName: 'Workshop',
        valueMinor: 10,
        expectedCloseDate: null,
      }),
    ).toEqual({
      ok: true,
      value: {
        title: 'New',
        offerText: null,
        offerName: 'Workshop',
        valueMinor: 10,
        expectedCloseDate: null,
      },
    });
    expect(validateDealChanges({ expectedCloseDate: '2027-01-15' })).toEqual({
      ok: true,
      value: { expectedCloseDate: '2027-01-15' },
    });
  });

  it.each([
    [{}, 'body'],
    [{ title: '' }, 'title'],
    [{ offerText: 'x'.repeat(2_001) }, 'offerText'],
    [{ offerName: 'x'.repeat(201) }, 'offerName'],
    [{ valueMinor: -5 }, 'valueMinor'],
    [{ expectedCloseDate: '2027-13-01' }, 'expectedCloseDate'],
  ])('refuses %o (%s)', (input, field) => {
    expect(validateDealChanges(input)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('applies changes to an open deal and refuses a closed one', () => {
    expect(applyDealChanges(deal(), { valueMinor: 7 }, T1)).toEqual({
      ok: true,
      value: deal({ valueMinor: 7, updatedAt: T1 }),
    });
    expect(applyDealChanges(deal({ stage: 'won' }), { valueMinor: 7 }, T1)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { stage: 'won' } },
    });
  });
});
