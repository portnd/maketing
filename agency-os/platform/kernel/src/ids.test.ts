import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAppError } from './errors.js';
import { parseId, uuidV7Generator, type TenantId } from './ids.js';

describe('parseId', () => {
  it('accepts a canonical UUID', () => {
    const result = parseId('TenantId', '0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f11');
    expect(result).toEqual({ ok: true, value: '0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f11' });
  });

  it('normalises upper-case input to lower case', () => {
    const result = parseId('TenantId', '0193A0B2-7C4E-7D21-9F3A-2B6C8D9E0F11');
    expect(result.ok && result.value).toBe('0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f11');
  });

  it.each([
    '',
    'not-a-uuid',
    '0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f1',
    '0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f111',
    '0193a0b2-7c4e-0d21-9f3a-2b6c8d9e0f11',
    '0193a0b2-7c4e-7d21-cf3a-2b6c8d9e0f11',
    ' 0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f11',
    "0193a0b2-7c4e-7d21-9f3a-2b6c8d9e0f11'; drop table tenants;--",
  ])('rejects %j with a validation error that names the field', (input) => {
    const result = parseId('TenantId', input);
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(isAppError(error)).toBe(true);
    expect(error?.code).toBe('VALIDATION_FAILED');
    expect(error?.details).toEqual({ field: 'TenantId' });
    // The message must never echo untrusted input (log-injection / data-leak guard).
    expect(error?.message).toBe('Invalid TenantId: not a UUID');
  });

  it('round-trips every RFC 4122 UUID', () => {
    fc.assert(
      fc.property(fc.uuid(), (uuid) => {
        const result = parseId('UserId', uuid);
        expect(result).toEqual({ ok: true, value: uuid.toLowerCase() });
      }),
    );
  });
});

describe('uuidV7Generator', () => {
  it('produces valid, version-7 identifiers', () => {
    const id = uuidV7Generator.next<'TenantId'>();
    expect(parseId('TenantId', id).ok).toBe(true);
    expect(id.charAt(14)).toBe('7');
  });

  it('produces unique identifiers', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uuidV7Generator.next<'UserId'>()));
    expect(ids.size).toBe(1000);
  });

  it('produces identifiers that sort by creation time', () => {
    const ids: TenantId[] = Array.from({ length: 200 }, () => uuidV7Generator.next<'TenantId'>());
    expect([...ids].sort((a, b) => a.localeCompare(b))).toEqual(ids);
  });
});
