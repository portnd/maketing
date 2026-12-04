import type { AppError, Result } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  changeTenantStatus,
  MAX_MONTHLY_CAP_MICROS,
  parseBudget,
  parseEmail,
  parseName,
  parseSlug,
} from './values.js';

const fieldOf = (result: Result<unknown, AppError>) =>
  result.ok ? undefined : result.error.details?.['field'];

describe('parseEmail', () => {
  it('trims and lower-cases the address', () => {
    expect(parseEmail('  Somchai@JE-Solar.CO.TH ')).toEqual({
      ok: true,
      value: 'somchai@je-solar.co.th',
    });
  });

  it.each(['', 'no-at-sign', 'a@b', 'two@@example.com', 'sp ace@example.com', '@example.com'])(
    'rejects %j',
    (raw) => {
      expect(fieldOf(parseEmail(raw))).toBe('email');
    },
  );

  it('accepts exactly 320 characters and rejects 321', () => {
    const local = (length: number) => `${'a'.repeat(length - '@example.com'.length)}@example.com`;
    expect(parseEmail(local(320)).ok).toBe(true);
    expect(parseEmail(local(321)).ok).toBe(false);
  });
});

describe('parseName', () => {
  it('trims the name', () => {
    expect(parseName('name', '  JE Solar  ')).toEqual({ ok: true, value: 'JE Solar' });
  });

  it.each(['', '   ', 'x'.repeat(201)])('rejects %j with the field it was given', (raw) => {
    expect(fieldOf(parseName('displayName', raw))).toBe('displayName');
  });

  it('accepts 200 characters', () => {
    expect(parseName('name', 'x'.repeat(200)).ok).toBe(true);
  });
});

describe('parseSlug', () => {
  it.each(['je-solar', 'a', 'a1', '0-9', 'x'.repeat(63)])('accepts %j', (slug) => {
    expect(parseSlug(slug)).toEqual({ ok: true, value: slug });
  });

  it.each(['', '-je', 'je-', 'JE', 'je_solar', 'je solar', 'x'.repeat(64)])(
    'rejects %j',
    (slug) => {
      expect(fieldOf(parseSlug(slug))).toBe('slug');
    },
  );
});

describe('changeTenantStatus', () => {
  it('suspends an active tenant and reactivates a suspended one', () => {
    expect(changeTenantStatus('active', 'suspended')).toEqual({ ok: true, value: 'suspended' });
    expect(changeTenantStatus('suspended', 'active')).toEqual({ ok: true, value: 'active' });
  });

  it('reports no change when the status is already the requested one', () => {
    expect(changeTenantStatus('active', 'active')).toEqual({ ok: true, value: undefined });
    expect(changeTenantStatus('suspended', 'suspended')).toEqual({ ok: true, value: undefined });
  });

  it.each(['active', 'suspended'] as const)('never moves an offboarded tenant to %s', (next) => {
    const result = changeTenantStatus('offboarded', next);
    expect(result.ok ? undefined : result.error.details).toEqual({ reason: 'tenant_offboarded' });
  });
});

describe('parseBudget', () => {
  it('defaults the warning ratio to 0.80 and the currency to USD', () => {
    expect(parseBudget({ monthlyCapMicros: 20_000_000n })).toEqual({
      ok: true,
      value: { monthlyCapMicros: 20_000_000n, currency: 'USD', warningRatio: '0.80' },
    });
  });

  it.each([
    ['0.8', '0.80'],
    ['0.05', '0.05'],
    ['0.99', '0.99'],
    ['0.01', '0.01'],
  ])('normalises the warning ratio %s to %s', (raw, normalised) => {
    const result = parseBudget({ monthlyCapMicros: 1n, warningRatio: raw });
    expect(result.ok && result.value.warningRatio).toBe(normalised);
  });

  it.each(['0', '0.0', '0.00', '1', '1.00', '0.999', '.5', '-0.5', 'abc'])(
    'rejects the warning ratio %j',
    (warningRatio) => {
      expect(fieldOf(parseBudget({ monthlyCapMicros: 1n, warningRatio }))).toBe('warningRatio');
    },
  );

  it('accepts caps from one micro-unit to USD 100,000 and nothing outside', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), (cap) => {
        const valid = cap > 0n && cap <= MAX_MONTHLY_CAP_MICROS;
        const result = parseBudget({ monthlyCapMicros: cap });
        expect(result.ok).toBe(valid);
        expect(fieldOf(result)).toBe(valid ? undefined : 'monthlyCapMicros');
      }),
    );
    expect(parseBudget({ monthlyCapMicros: MAX_MONTHLY_CAP_MICROS }).ok).toBe(true);
    expect(parseBudget({ monthlyCapMicros: MAX_MONTHLY_CAP_MICROS + 1n }).ok).toBe(false);
  });
});
