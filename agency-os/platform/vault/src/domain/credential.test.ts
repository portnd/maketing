import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  associatedData,
  CREDENTIAL_PURPOSES,
  credentialViolation,
  isCredentialPurpose,
  MAX_ACTOR_ID_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_SECRET_BYTES,
  PROVIDER_FORMAT,
  rotationDue,
  ROTATION_INTERVAL_DAYS,
} from './credential.js';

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

  it.each(['tenantId', 'credentialId', 'provider', 'purpose'] as const)(
    'refuses a binding whose %s contains the separator, and says why',
    (field) => {
      const binding = { ...BINDING, [field]: 'a\u001fb' };
      expect(() => associatedData(binding)).toThrow(
        new RangeError('credential binding must not contain the unit separator'),
      );
    },
  );
});

describe('rotationDue', () => {
  it(`is ${String(ROTATION_INTERVAL_DAYS)} days after the credential was stored`, () => {
    expect(rotationDue(new Date('2026-12-01T00:00:00Z')).toISOString()).toBe(
      '2027-03-01T00:00:00.000Z',
    );
  });
});

describe('PROVIDER_FORMAT', () => {
  // Must match the vault.credentials provider CHECK: '^[a-z][a-z0-9_]{1,39}$'.
  it.each(['meta', 'line_oa', 'google_business_profile', 'ga4', 'x1', `a${'b'.repeat(39)}`])(
    'accepts %s',
    (provider) => {
      expect(provider).toMatch(PROVIDER_FORMAT);
    },
  );

  it.each([
    ['a single character', 'm'],
    ['41 characters', `a${'b'.repeat(40)}`],
    ['a leading digit', '4meta'],
    ['a leading underscore', '_meta'],
    ['upper case', 'Meta'],
    ['a hyphen', 'line-oa'],
    ['a space', 'meta ads'],
    ['a valid name after a bad prefix', '1meta'],
    ['a valid name before a bad suffix', 'meta!'],
    ['a trailing newline', 'meta\n'],
    ['the empty string', ''],
  ])('rejects %s', (_case, provider) => {
    expect(provider).not.toMatch(PROVIDER_FORMAT);
  });
});

describe('isCredentialPurpose', () => {
  it.each(['read', 'write'])('accepts %s', (purpose) => {
    expect(isCredentialPurpose(purpose)).toBe(true);
  });

  it.each(['', 'admin', 'READ', 'read '])('rejects %j', (purpose) => {
    expect(isCredentialPurpose(purpose)).toBe(false);
  });

  it('lists exactly the purposes the vault.credentials CHECK allows', () => {
    expect(CREDENTIAL_PURPOSES).toEqual(['read', 'write']);
  });
});

describe('credentialViolation', () => {
  const DRAFT = {
    provider: 'meta',
    purpose: 'read',
    label: 'Meta system user (ads_read)',
    actorId: 'user-1',
    secret: 'EAAG-token',
  };
  const violation = (change: Partial<typeof DRAFT>) => credentialViolation({ ...DRAFT, ...change });

  it('accepts a valid draft', () => {
    expect(violation({})).toBeUndefined();
  });

  it('checks the provider format', () => {
    expect(violation({ provider: 'Meta Ads' })).toEqual({
      field: 'provider',
      message: 'unknown provider format',
    });
  });

  it('checks the purpose', () => {
    expect(violation({ purpose: 'admin' })).toEqual({
      field: 'purpose',
      message: 'unknown purpose',
    });
  });

  describe('label', () => {
    const tooLong = { field: 'label', message: 'label must be 1 to 200 characters' };

    it.each([
      ['empty', ''],
      ['only whitespace', ' \t\n '],
      ['201 characters', 'x'.repeat(MAX_LABEL_LENGTH + 1)],
      ['201 characters after trimming', ` ${'x'.repeat(MAX_LABEL_LENGTH + 1)} `],
    ])('rejects a label that is %s', (_case, label) => {
      expect(violation({ label })).toEqual(tooLong);
    });

    it.each([
      ['one character', 'x'],
      ['200 characters', 'x'.repeat(MAX_LABEL_LENGTH)],
      ['200 characters once trimmed', `  ${'x'.repeat(MAX_LABEL_LENGTH)}  `],
      ['200 Thai characters', 'ก'.repeat(MAX_LABEL_LENGTH)],
      // 200 code points but 400 UTF-16 units: PostgreSQL's char_length counts 200.
      ['200 emoji', '🔑'.repeat(MAX_LABEL_LENGTH)],
    ])('accepts a label of %s', (_case, label) => {
      expect(violation({ label })).toBeUndefined();
    });

    it('counts emoji as one character each', () => {
      expect(violation({ label: '🔑'.repeat(MAX_LABEL_LENGTH + 1) })).toEqual(tooLong);
    });
  });

  describe('actor id', () => {
    const invalid = { field: 'createdBy', message: 'actor id must be 1 to 200 characters' };

    it.each([
      ['empty', ''],
      ['201 characters', 'u'.repeat(MAX_ACTOR_ID_LENGTH + 1)],
    ])('rejects an actor id that is %s', (_case, actorId) => {
      expect(violation({ actorId })).toEqual(invalid);
    });

    it.each([
      ['one character', 'u'],
      ['200 characters', 'u'.repeat(MAX_ACTOR_ID_LENGTH)],
    ])('accepts an actor id of %s', (_case, actorId) => {
      expect(violation({ actorId })).toBeUndefined();
    });
  });

  describe('secret', () => {
    const invalid = { field: 'secret', message: 'secret must be 1 to 32768 bytes' };

    it('allows 32 KiB of UTF-8', () => {
      expect(MAX_SECRET_BYTES).toBe(32 * 1024);
      expect(violation({ secret: 'x'.repeat(32 * 1024) })).toBeUndefined();
      expect(violation({ secret: 'x' })).toBeUndefined();
    });

    it.each([
      ['empty', ''],
      ['32 KiB plus one byte', 'x'.repeat(32 * 1024 + 1)],
      // 10923 Thai characters are 32769 UTF-8 bytes but only 10923 UTF-16 units.
      ['over 32 KiB once encoded as UTF-8', 'ก'.repeat(10_923)],
    ])('rejects a secret that is %s', (_case, secret) => {
      expect(violation({ secret })).toEqual(invalid);
    });

    it('never puts the secret in the message', () => {
      const secret = `EAAG${'z'.repeat(40_000)}`;
      expect(JSON.stringify(violation({ secret }))).not.toContain('EAAG');
    });
  });

  it('reports the first rule broken, in a fixed order', () => {
    expect(
      credentialViolation({ provider: 'X', purpose: 'x', label: '', actorId: '', secret: '' }),
    ).toMatchObject({ field: 'provider' });
    expect(
      credentialViolation({ ...DRAFT, purpose: 'x', label: '', actorId: '', secret: '' }),
    ).toMatchObject({ field: 'purpose' });
    expect(credentialViolation({ ...DRAFT, label: '', actorId: '', secret: '' })).toMatchObject({
      field: 'label',
    });
    expect(credentialViolation({ ...DRAFT, actorId: '', secret: '' })).toMatchObject({
      field: 'createdBy',
    });
  });
});
