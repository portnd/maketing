import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { MAX_PAYLOAD_BYTES, validateOutboxEvent, type OutboxEventInput } from './outbox-event.js';

const valid: OutboxEventInput = {
  tenantId: '00000000-0000-7000-8000-000000000001' as TenantId,
  aggregateType: 'approval',
  aggregateId: 'a-1',
  eventType: 'approval.decided',
  payload: { decision: 'approve', nested: { amount: 1.5, tags: ['x'] } },
  occurredAt: new Date('2026-12-01T00:00:00.000Z'),
};

const fieldOf = (input: OutboxEventInput) => {
  const result = validateOutboxEvent(input);
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('validateOutboxEvent', () => {
  it('accepts a well-formed event', () => {
    expect(validateOutboxEvent(valid)).toEqual({ ok: true, value: valid });
  });

  it.each([
    ['aggregateType', { aggregateType: '' }],
    ['aggregateType', { aggregateType: 'x'.repeat(101) }],
    ['aggregateId', { aggregateId: '' }],
    ['aggregateId', { aggregateId: 'x'.repeat(201) }],
    ['eventType', { eventType: 'decided' }],
    ['eventType', { eventType: 'Approval.Decided' }],
    ['eventType', { eventType: 'approval.decided!' }],
    ['eventType', { eventType: '!approval.decided' }],
    ['eventType', { eventType: 'approval..decided' }],
    ['occurredAt', { occurredAt: new Date(Number.NaN) }],
    ['payload', { payload: { ratio: Number.POSITIVE_INFINITY } }],
    ['payload', { payload: { deep: [{ n: Number.NaN }] } }],
  ])('rejects an invalid %s', (field, change) => {
    expect(fieldOf({ ...valid, ...change })).toBe(field);
  });

  it('rejects a payload over the size limit, measured in UTF-8 bytes', () => {
    const payload = { text: 'ก'.repeat(Math.ceil(MAX_PAYLOAD_BYTES / 3) + 1) };
    expect(fieldOf({ ...valid, payload })).toBe('payload');
  });

  it.each([
    ['aggregateType', { aggregateType: 'a' }],
    ['aggregateType', { aggregateType: 'a'.repeat(100) }],
    ['aggregateId', { aggregateId: 'a' }],
    ['aggregateId', { aggregateId: 'a'.repeat(200) }],
  ])('accepts the boundary value of %s', (_field, change) => {
    expect(validateOutboxEvent({ ...valid, ...change }).ok).toBe(true);
  });

  it('accepts a payload of exactly the size limit', () => {
    const overhead = Buffer.byteLength(JSON.stringify({ text: '' }), 'utf8');
    const payload = { text: 'x'.repeat(MAX_PAYLOAD_BYTES - overhead) };
    expect(validateOutboxEvent({ ...valid, payload }).ok).toBe(true);
  });

  it('accepts nulls, booleans and nested arrays, and rejects one bad number among good ones', () => {
    expect(
      validateOutboxEvent({ ...valid, payload: { a: null, b: true, c: [1, [2, 'x']] } }).ok,
    ).toBe(true);
    expect(fieldOf({ ...valid, payload: { fine: 1, alsoFine: 'x', bad: Number.NaN } })).toBe(
      'payload',
    );
  });

  it('returns a VALIDATION_FAILED error that explains the rule', () => {
    const result = validateOutboxEvent({ ...valid, aggregateType: '' });
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Invalid outbox event: aggregate type must be 1–100 characters',
    });
  });

  it.each<[string, Partial<OutboxEventInput>, string]>([
    ['aggregateId', { aggregateId: '' }, 'aggregate id must be 1–200 characters'],
    [
      'eventType',
      { eventType: 'x' },
      'event type must be dotted lower snake case, e.g. approval.decided',
    ],
    ['occurredAt', { occurredAt: new Date(Number.NaN) }, 'occurredAt is not a valid date'],
    ['payload', { payload: { n: Number.NaN } }, 'payload numbers must be finite'],
  ])('explains an invalid %s', (_field, change, message) => {
    const result = validateOutboxEvent({ ...valid, ...change });
    expect(result.ok ? '' : result.error.message).toBe(`Invalid outbox event: ${message}`);
  });
});
