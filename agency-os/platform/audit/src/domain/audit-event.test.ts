import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { MAX_METADATA_BYTES, validateAuditEvent, type AuditEventInput } from './audit-event.js';

const valid: AuditEventInput = {
  tenantId: '00000000-0000-7000-8000-000000000001' as TenantId,
  occurredAt: new Date('2026-12-01T03:00:00.000Z'),
  actor: { type: 'agent', id: 'conversation-agent' },
  action: 'booking.confirmed',
  target: { type: 'booking', id: 'b-123' },
  metadata: { channel: 'line', autonomyLevel: 'L2' },
};

const fieldOf = (input: AuditEventInput) => {
  const result = validateAuditEvent(input);
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('validateAuditEvent', () => {
  it('accepts a well-formed event, with or without target and metadata', () => {
    expect(validateAuditEvent(valid)).toEqual({ ok: true, value: valid });
    const { target: _target, metadata: _metadata, ...minimal } = valid;
    expect(validateAuditEvent(minimal).ok).toBe(true);
  });

  it('rejects an invalid date', () => {
    expect(fieldOf({ ...valid, occurredAt: new Date(Number.NaN) })).toBe('occurredAt');
  });

  it('rejects an unknown actor type', () => {
    expect(fieldOf({ ...valid, actor: { type: 'robot' as 'agent', id: 'x' } })).toBe('actor.type');
  });

  it.each(['', 'x'.repeat(201)])('rejects actor id of length %#', (id) => {
    expect(fieldOf({ ...valid, actor: { type: 'user', id } })).toBe('actor.id');
  });

  it.each([
    'booking',
    'Booking.Confirmed',
    'booking.',
    '.booking',
    'booking confirmed',
    'booking.con-firmed',
  ])('rejects action %j', (action) => {
    expect(fieldOf({ ...valid, action })).toBe('action');
  });

  it.each([
    { type: '', id: 'x' },
    { type: 'x'.repeat(101), id: 'x' },
    { type: 'booking', id: '' },
    { type: 'booking', id: 'x'.repeat(201) },
  ])('rejects target %#', (target) => {
    expect(fieldOf({ ...valid, target })).toBe('target');
  });

  it('rejects metadata that cannot be canonicalised', () => {
    expect(fieldOf({ ...valid, metadata: { ratio: Number.NaN } })).toBe('metadata');
  });

  it('rejects metadata larger than the limit, measured in UTF-8 bytes', () => {
    const thai = 'ก'.repeat(Math.ceil(MAX_METADATA_BYTES / 3) + 1);
    expect(fieldOf({ ...valid, metadata: { note: thai } })).toBe('metadata');
  });

  it('produces messages that do not echo the input', () => {
    const result = validateAuditEvent({ ...valid, actor: { type: 'user', id: '' } });
    expect(result.ok ? '' : result.error.message).toBe(
      'Invalid audit event: actor id must be 1–200 characters',
    );
  });
});
