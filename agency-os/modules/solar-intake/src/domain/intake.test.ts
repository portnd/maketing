import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION } from './consent.js';
import {
  MAX_SURVEY_DAYS_AHEAD,
  epochDay,
  parseIntakeSubmission,
  parseLocation,
  systemTypeFor,
  type IntakeSubmissionInput,
} from './intake.js';

const TODAY = '2026-12-09';

const INPUT: IntakeSubmissionInput = {
  consentVersion: CONSENT_VERSION,
  location: { lat: 18.3381875, lng: 99.5429375 },
  addressNote: '  บ้านรั้วสีขาว  ',
  roofType: 'tile',
  daytimeUse: 'some',
  plannedLoads: ['ev', 'air_conditioner', 'ev'],
  batteryInterest: 'unsure',
  phase: 'single',
  usage: { kind: 'bill_amount', amountSatang: 300_000 },
  surveySlots: [
    { date: '2026-12-12', window: 'afternoon' },
    { date: '2026-12-11', window: 'morning' },
  ],
  note: '',
};

function fieldOf(input: IntakeSubmissionInput): unknown {
  const parsed = parseIntakeSubmission(input, TODAY);
  if (parsed.ok) throw new Error('expected a refusal');
  expect(parsed.error.code).toBe('VALIDATION_FAILED');
  return parsed.error.details?.['field'];
}

describe('parseIntakeSubmission', () => {
  it('accepts a submission and normalises it', () => {
    expect(parseIntakeSubmission(INPUT, TODAY)).toEqual({
      ok: true,
      value: {
        consentVersion: CONSENT_VERSION,
        location: { lat: 18.338188, lng: 99.542938 },
        addressNote: 'บ้านรั้วสีขาว',
        roofType: 'tile',
        daytimeUse: 'some',
        plannedLoads: ['air_conditioner', 'ev'],
        batteryInterest: 'unsure',
        phase: 'single',
        usage: { kind: 'bill_amount', amountSatang: 300_000 },
        surveySlots: [
          { date: '2026-12-11', window: 'morning' },
          { date: '2026-12-12', window: 'afternoon' },
        ],
        note: null,
      },
    });
  });

  it('orders two windows on the same day morning first', () => {
    const parsed = parseIntakeSubmission(
      {
        ...INPUT,
        surveySlots: [
          { date: '2026-12-11', window: 'afternoon' },
          { date: '2026-12-11', window: 'morning' },
        ],
      },
      TODAY,
    );
    expect(parsed.ok && parsed.value.surveySlots.map((s) => s.window)).toEqual([
      'morning',
      'afternoon',
    ]);
  });

  it('keeps the usage kinds that carry no amount', () => {
    for (const kind of ['pea_lookup', 'unsure'] as const) {
      const parsed = parseIntakeSubmission({ ...INPUT, usage: { kind, amountSatang: 5 } }, TODAY);
      expect(parsed.ok && parsed.value.usage).toEqual({ kind });
    }
  });

  it('accepts no survey dates and no notes', () => {
    const { addressNote: _a, note: _n, ...rest } = INPUT;
    const parsed = parseIntakeSubmission({ ...rest, surveySlots: [] }, TODAY);
    expect(
      parsed.ok && [parsed.value.addressNote, parsed.value.note, parsed.value.surveySlots],
    ).toEqual([null, null, []]);
  });

  it.each([
    ['an old consent', { ...INPUT, consentVersion: '2020-01-01' }, 'consentVersion'],
    ['a pin abroad', { ...INPUT, location: { lat: 35.68, lng: 139.76 } }, 'location'],
    ['a long address note', { ...INPUT, addressNote: 'ก'.repeat(201) }, 'addressNote'],
    ['an unknown roof', { ...INPUT, roofType: 'thatch' }, 'roofType'],
    ['an unknown daytime answer', { ...INPUT, daytimeUse: 'always' }, 'daytimeUse'],
    ['an unknown load', { ...INPUT, plannedLoads: ['pool_pump'] }, 'plannedLoads.0'],
    ['an unknown battery answer', { ...INPUT, batteryInterest: 'maybe' }, 'batteryInterest'],
    ['an unknown phase', { ...INPUT, phase: 'two' }, 'phase'],
    ['an unknown usage kind', { ...INPUT, usage: { kind: 'guess' } }, 'usage.kind'],
    ['a bill with no amount', { ...INPUT, usage: { kind: 'bill_amount' } }, 'usage.amountSatang'],
    [
      'a bill under one baht',
      { ...INPUT, usage: { kind: 'bill_amount', amountSatang: 99 } },
      'usage.amountSatang',
    ],
    [
      'four survey dates',
      {
        ...INPUT,
        surveySlots: ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'].map((date) => ({
          date,
          window: 'morning',
        })),
      },
      'surveySlots',
    ],
    [
      'a date that does not exist',
      { ...INPUT, surveySlots: [{ date: '2026-02-30', window: 'morning' }] },
      'surveySlots.0.date',
    ],
    [
      'today',
      { ...INPUT, surveySlots: [{ date: TODAY, window: 'morning' }] },
      'surveySlots.0.date',
    ],
    [
      'a date too far ahead',
      { ...INPUT, surveySlots: [{ date: '2027-02-08', window: 'morning' }] },
      'surveySlots.0.date',
    ],
    [
      'an unknown window',
      { ...INPUT, surveySlots: [{ date: '2026-12-11', window: 'evening' }] },
      'surveySlots.0.window',
    ],
    [
      'the same slot twice',
      {
        ...INPUT,
        surveySlots: [
          { date: '2026-12-11', window: 'morning' },
          { date: '2026-12-11', window: 'morning' },
        ],
      },
      'surveySlots.1',
    ],
    ['a long note', { ...INPUT, note: 'x'.repeat(501) }, 'note'],
  ] as const)('refuses %s', (_name, input, field) => {
    expect(fieldOf(input as IntakeSubmissionInput)).toBe(field);
  });

  it('accepts the last day of the survey window', () => {
    const last = new Date((epochDay(TODAY) ?? 0) * 86_400_000 + MAX_SURVEY_DAYS_AHEAD * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(
      parseIntakeSubmission({ ...INPUT, surveySlots: [{ date: last, window: 'morning' }] }, TODAY)
        .ok,
    ).toBe(true);
  });

  it('treats a bad "today" as a bug, not a customer error', () => {
    expect(() => parseIntakeSubmission(INPUT, 'yesterday')).toThrow(/valid today/u);
  });
});

describe('parseLocation', () => {
  it('refuses numbers that are not finite', () => {
    const parsed = parseLocation({ lat: Number.NaN, lng: 99 });
    expect(!parsed.ok && parsed.error.details).toEqual({ field: 'location' });
  });

  it.each([
    [5.49, 100],
    [20.51, 100],
    [13, 97.29],
    [13, 105.71],
  ])('refuses %f, %f outside Thailand', (lat, lng) => {
    expect(parseLocation({ lat, lng }).ok).toBe(false);
  });

  it('accepts the corners of the box', () => {
    expect(parseLocation({ lat: 5.5, lng: 97.3 }).ok).toBe(true);
    expect(parseLocation({ lat: 20.5, lng: 105.7 }).ok).toBe(true);
  });
});

describe('epochDay', () => {
  it('counts days since 1970 for a real date', () => {
    expect(epochDay('1970-01-02')).toBe(1);
  });

  it.each(['2026-13-01', '2026-1-01', '20261209', '2026-12-32'])('rejects %s', (value) => {
    expect(epochDay(value)).toBeNull();
  });
});

describe('systemTypeFor', () => {
  it('prices a wanted battery as hybrid and anything else as on-grid', () => {
    expect(systemTypeFor('yes')).toBe('hybrid');
    expect(systemTypeFor('no')).toBe('on_grid');
    expect(systemTypeFor('unsure')).toBe('on_grid');
  });
});
