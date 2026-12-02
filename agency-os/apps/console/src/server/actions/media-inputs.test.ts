import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  parseAppliedForm,
  parseGuardrailsForm,
  parseKillSwitchForm,
  parseProposalDecisionForm,
  parseWindowQuery,
  scaleDecimal,
} from './media-inputs';

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') data.set(name, value);
    else for (const item of value) data.append(name, item);
  }
  return data;
}

const firstPath = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues[0]?.path.map(String).join('.');

describe('scaleDecimal', () => {
  it.each<[string, number, number | undefined]>([
    ['3500', 2, 350_000],
    ['3,500.5', 2, 350_050],
    [' 0.01 ', 2, 1],
    ['30', 2, 3_000],
    ['12.5', 2, 1_250],
    ['1000', 0, 1_000],
    ['1.5', 0, undefined],
    ['1.234', 2, undefined],
    ['-1', 2, undefined],
    ['1e3', 2, undefined],
    ['', 2, undefined],
    ['.5', 2, undefined],
    ['1.', 2, undefined],
    ['1.2.3', 2, undefined],
    ['9'.repeat(16), 2, undefined],
  ])('%j with %i digits is %j', (raw, digits, expected) => {
    expect(scaleDecimal(raw, digits)).toBe(expected);
  });

  it('is exact: whole and fraction scale without floating point error', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9_999_999_999 }),
        fc.integer({ min: 0, max: 99 }),
        (whole, cents) => {
          const text = `${String(whole)}.${String(cents).padStart(2, '0')}`;
          expect(scaleDecimal(text, 2)).toBe(whole * 100 + cents);
        },
      ),
    );
  });

  it('never returns a negative or unsafe number', () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 0, max: 3 }), (raw, digits) => {
        const scaled = scaleDecimal(raw, digits) ?? 0;
        expect(scaled).toBeGreaterThanOrEqual(0);
        expect(Number.isSafeInteger(scaled)).toBe(true);
      }),
    );
  });
});

describe('guardrails form', () => {
  const valid = {
    maxChangePercent: '30',
    proposalValidityDays: '7',
    capCurrency: ['thb', ''],
    capDaily: ['5,000', ''],
    capMonthly: ['150000.50', ''],
    campaignId: ['120000000002', '120000000001'],
    extraCampaignIds: '120000000003, 120000000001\n120000000004',
  };

  it('converts percent to basis points and baht to satang, dropping blank cap rows', () => {
    expect(parseGuardrailsForm(form(valid)).data).toEqual({
      maxChangeBp: 3_000,
      proposalValidityDays: 7,
      spendCaps: [{ currency: 'THB', dailyCapMinor: 500_000, monthlyCapMinor: 15_000_050 }],
      allowedCampaignIds: ['120000000001', '120000000002', '120000000003', '120000000004'],
    });
  });

  it('uses the currency minor unit (JPY has none)', () => {
    const parsed = parseGuardrailsForm(
      form({ ...valid, capCurrency: ['JPY'], capDaily: ['1000'], capMonthly: ['30000'] }),
    );
    expect(parsed.data?.spendCaps).toEqual([
      { currency: 'JPY', dailyCapMinor: 1_000, monthlyCapMinor: 30_000 },
    ]);
  });

  it('accepts no caps and no campaigns (the API then refuses every proposal)', () => {
    expect(
      parseGuardrailsForm(form({ maxChangePercent: '20', proposalValidityDays: '3' })).data,
    ).toEqual({
      maxChangeBp: 2_000,
      proposalValidityDays: 3,
      spendCaps: [],
      allowedCampaignIds: [],
    });
  });

  it.each<[string, Record<string, string | readonly string[]>, string]>([
    ['a zero maximum change', { maxChangePercent: '0' }, 'maxChangeBp'],
    ['a maximum change over 100%', { maxChangePercent: '100.01' }, 'maxChangeBp'],
    ['a maximum change in words', { maxChangePercent: 'สามสิบ' }, 'maxChangeBp'],
    ['a validity of 0 days', { proposalValidityDays: '0' }, 'proposalValidityDays'],
    ['a validity over 30 days', { proposalValidityDays: '31' }, 'proposalValidityDays'],
    ['a currency that is not a code', { capCurrency: ['บาท'] }, 'spendCaps.0'],
    ['a daily cap of zero', { capDaily: ['0'] }, 'spendCaps.0'],
    ['a cap with too many decimals', { capDaily: ['1.234'] }, 'spendCaps.0'],
    ['a monthly cap below the daily cap', { capMonthly: ['4999'] }, 'spendCaps.0'],
    ['a campaign id with letters', { extraCampaignIds: 'abc' }, 'extraCampaignIds'],
  ])('refuses %s', (_name, override, path) => {
    expect(firstPath(parseGuardrailsForm(form({ ...valid, ...override })))).toBe(path);
  });

  it('refuses the same currency twice and more caps than the API takes', () => {
    const twice = parseGuardrailsForm(
      form({
        ...valid,
        capCurrency: ['THB', 'thb'],
        capDaily: ['1', '1'],
        capMonthly: ['1', '1'],
      }),
    );
    expect(firstPath(twice)).toBe('spendCaps.1');
    const codes = Array.from({ length: 11 }, (_, index) => `C${String.fromCharCode(65 + index)}X`);
    const many = parseGuardrailsForm(
      form({
        ...valid,
        capCurrency: codes,
        capDaily: codes.map(() => '1'),
        capMonthly: codes.map(() => '1'),
      }),
    );
    expect(firstPath(many)).toBe('spendCaps');
  });

  it('refuses more allowed campaigns than the API takes', () => {
    const ids = Array.from({ length: 201 }, (_, index) => String(100 + index));
    expect(firstPath(parseGuardrailsForm(form({ ...valid, campaignId: ids })))).toBe(
      'extraCampaignIds',
    );
  });
});

describe('kill switch form', () => {
  it('stops with a stop reason once confirmed', () => {
    expect(
      parseKillSwitchForm(form({ state: 'stopped', reason: 'overspend', confirm: 'yes' })).data,
    ).toEqual({ state: 'stopped', reason: 'overspend' });
  });

  it('resumes with a resume reason once confirmed', () => {
    expect(
      parseKillSwitchForm(form({ state: 'active', reason: 'issue_resolved', confirm: 'yes' })).data,
    ).toEqual({ state: 'active', reason: 'issue_resolved' });
  });

  it.each<[string, Record<string, string>]>([
    ['without the confirmation', { state: 'stopped', reason: 'overspend' }],
    [
      'with a resume reason to stop',
      { state: 'stopped', reason: 'issue_resolved', confirm: 'yes' },
    ],
    ['with a stop reason to resume', { state: 'active', reason: 'overspend', confirm: 'yes' }],
    ['with an unknown state', { state: 'paused', reason: 'other', confirm: 'yes' }],
    ['with free text as the reason', { state: 'stopped', reason: 'ลูกค้าโทรมา', confirm: 'yes' }],
  ])('refuses a change %s', (_name, fields) => {
    expect(parseKillSwitchForm(form(fields)).success).toBe(false);
  });
});

describe('proposal decision and applied forms', () => {
  it('approves without a note but rejects only with a reason', () => {
    expect(parseProposalDecisionForm(form({ decision: 'approve', note: ' ' })).data).toEqual({
      decision: 'approve',
      note: undefined,
    });
    expect(firstPath(parseProposalDecisionForm(form({ decision: 'reject' })))).toBe('note');
    expect(parseProposalDecisionForm(form({ decision: 'reject', note: 'CPL สูงเกิน' })).data).toEqual(
      { decision: 'reject', note: 'CPL สูงเกิน' },
    );
    expect(parseProposalDecisionForm(form({ decision: 'apply' })).success).toBe(false);
    expect(
      parseProposalDecisionForm(form({ decision: 'approve', note: 'ก'.repeat(2_001) })).success,
    ).toBe(false);
  });

  it('needs a note of what was changed in Ads Manager', () => {
    expect(parseAppliedForm(form({ note: ' ปรับแล้ว ' })).data).toEqual({ note: 'ปรับแล้ว' });
    expect(parseAppliedForm(form({ note: '  ' })).success).toBe(false);
    expect(parseAppliedForm(form({ note: 'ก'.repeat(2_001) })).success).toBe(false);
  });
});

describe('window query', () => {
  it.each<[Record<string, string | string[] | undefined>, 7 | 28]>([
    [{}, 7],
    [{ window: '28' }, 28],
    [{ window: '7' }, 7],
    [{ window: '90' }, 7],
    [{ window: ['28', '7'] }, 7],
  ])('%j shows %i days', (query, expected) => {
    expect(parseWindowQuery(query)).toBe(expected);
  });
});
