import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { associatedData, rotationDue, ROTATION_INTERVAL_DAYS } from './credential.js';

const BINDING = {
  tenantId: '01938f3e-0000-7000-8000-000000000001',
  credentialId: '01938f3e-0000-7000-8000-000000000002',
  provider: 'meta',
  purpose: 'read' as const,
};

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('associatedData', () => {
  it('encodes a versioned, separated binding', () => {
    expect(decode(associatedData(BINDING))).toBe(
      'agency-os/vault/v1\u001f01938f3e-0000-7000-8000-000000000001\u001f01938f3e-0000-7000-8000-000000000002\u001fmeta\u001fread',
    );
  });

  it.each([
    ['tenant', { tenantId: '01938f3e-0000-7000-8000-000000000009' }],
    ['credential', { credentialId: '01938f3e-0000-7000-8000-000000000009' }],
    ['provider', { provider: 'line_oa' }],
    ['purpose', { purpose: 'write' as const }],
  ])('changes when the %s changes', (_field, change) => {
    expect(decode(associatedData({ ...BINDING, ...change }))).not.toBe(
      decode(associatedData(BINDING)),
    );
  });

  it('is unambiguous: different bindings never encode the same', () => {
    const part = fc.string({ maxLength: 12 }).filter((value) => !value.includes('\u001f'));
    fc.assert(
      fc.property(part, part, part, part, (a, b, c, d) => {
        const one = { tenantId: a, credentialId: b, provider: c, purpose: 'read' as const };
        const two = {
          tenantId: a + b,
          credentialId: '',
          provider: c + d,
          purpose: 'read' as const,
        };
        fc.pre(a !== two.tenantId || b !== '' || c !== two.provider);
        expect(decode(associatedData(one))).not.toBe(decode(associatedData(two)));
      }),
    );
  });

  it('refuses a binding that contains the separator', () => {
    expect(() => associatedData({ ...BINDING, provider: 'me\u001fta' })).toThrow(RangeError);
  });
});

describe('rotationDue', () => {
  it(`is ${String(ROTATION_INTERVAL_DAYS)} days after the credential was stored`, () => {
    expect(rotationDue(new Date('2026-12-01T00:00:00Z')).toISOString()).toBe(
      '2027-03-01T00:00:00.000Z',
    );
  });
});
