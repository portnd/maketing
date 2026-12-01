import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeCursor, decodeIdCursor, encodeCursor, encodeIdCursor } from './cursor.js';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('cursor codec', () => {
  it('round-trips any timestamp and id', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2000-01-01T00:00:00Z'),
          max: new Date('2100-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.uuid(),
        (createdAt, id) => {
          expect(decodeCursor(encodeCursor({ createdAt, id }))).toEqual({
            ok: true,
            value: { createdAt, id },
          });
        },
      ),
    );
  });

  it('produces URL-safe tokens', () => {
    const token = encodeCursor({
      createdAt: new Date(0),
      id: '00000000-0000-7000-8000-000000000001',
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(257)],
    ['not base64url', 'abc+/='],
    ['not JSON', Buffer.from('nope').toString('base64url')],
    ['wrong shape', encode({ c: '2026-12-01T00:00:00.000Z' })],
    ['bad date', encode({ c: 'yesterday', i: '00000000-0000-7000-8000-000000000001' })],
    ['bad id', encode({ c: '2026-12-01T00:00:00.000Z', i: "1' OR '1'='1" })],
    [
      'extra fields',
      encode({ c: '2026-12-01T00:00:00.000Z', i: '00000000-0000-7000-8000-000000000001', t: 'x' }),
    ],
  ])('rejects a cursor that is %s', (_label, token) => {
    const result = decodeCursor(token);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'cursor' },
    });
  });
});

describe('id cursor codec', () => {
  it('round-trips any id, normalised to lower case', () => {
    fc.assert(
      fc.property(fc.uuid(), (id) => {
        expect(decodeIdCursor(encodeIdCursor(id.toUpperCase()))).toEqual({
          ok: true,
          value: id.toLowerCase(),
        });
      }),
    );
  });

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(257)],
    ['not base64url', 'abc+/='],
    ['not JSON', Buffer.from('nope').toString('base64url')],
    ['missing id', encode({})],
    ['bad id', encode({ i: "1' OR '1'='1" })],
    [
      'an approval cursor',
      encode({ c: '2026-12-01T00:00:00.000Z', i: '00000000-0000-7000-8000-000000000001' }),
    ],
  ])('rejects a cursor that is %s', (_label, token) => {
    const result = decodeIdCursor(token);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'cursor' },
    });
  });
});
