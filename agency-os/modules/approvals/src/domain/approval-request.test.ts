import type { TenantId, UserId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  decideApproval,
  expireIfDue,
  MAX_KIND_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_PAYLOAD_BYTES,
  openApprovalRequest,
  type ApprovalId,
  type ApprovalRequest,
  type OpenApprovalInput,
} from './approval-request.js';

const now = new Date('2026-12-01T03:00:00.000Z');
const later = (ms: number) => new Date(now.getTime() + ms);
const id = '00000000-0000-7000-8000-0000000000a1' as ApprovalId;
const approver = '00000000-0000-7000-8000-0000000000b1' as UserId;

const input: OpenApprovalInput = {
  tenantId: '00000000-0000-7000-8000-000000000001' as TenantId,
  kind: 'content.publish',
  subject: { type: 'content_item', id: 'post-42' },
  requestedBy: { type: 'agent', id: 'content-agent' },
  payload: { caption: 'Sound bath for your team', channel: 'instagram' },
  expiresAt: later(86_400_000),
};

function open(overrides: Partial<OpenApprovalInput> = {}): ApprovalRequest {
  const result = openApprovalRequest({ ...input, ...overrides }, id, now);
  if (!result.ok) throw result.error;
  return result.value;
}

const fieldOf = (overrides: Partial<OpenApprovalInput>) => {
  const result = openApprovalRequest({ ...input, ...overrides }, id, now);
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('openApprovalRequest', () => {
  it('opens a pending request stamped with the current time', () => {
    expect(open()).toEqual({ ...input, id, status: 'pending', createdAt: now });
  });

  it('defaults to an empty payload and no expiry', () => {
    const { payload: _payload, expiresAt: _expiresAt, ...minimal } = input;
    const request = openApprovalRequest(minimal, id, now);
    expect(request.ok && request.value.payload).toEqual({});
    expect(request.ok && 'expiresAt' in request.value).toBe(false);
  });

  it('accepts a kind of exactly the maximum length', () => {
    const kind = `a.${'b'.repeat(MAX_KIND_LENGTH - 2)}`;
    expect(openApprovalRequest({ ...input, kind }, id, now).ok).toBe(true);
  });

  it.each<[string, Partial<OpenApprovalInput>]>([
    ['kind', { kind: 'publish' }],
    ['kind', { kind: 'Content.Publish' }],
    ['kind', { kind: `a.${'b'.repeat(MAX_KIND_LENGTH - 1)}` }],
    ['subject', { subject: { type: '', id: 'x' } }],
    ['subject', { subject: { type: 'x', id: 'y'.repeat(201) } }],
    ['requestedBy', { requestedBy: { type: 'robot' as 'agent', id: 'x' } }],
    ['requestedBy', { requestedBy: { type: 'agent', id: '' } }],
    ['expiresAt', { expiresAt: now }],
    ['expiresAt', { expiresAt: new Date(Number.NaN) }],
    ['payload', { payload: { big: 'x'.repeat(MAX_PAYLOAD_BYTES) } }],
  ])('rejects an invalid %s', (field, overrides) => {
    expect(fieldOf(overrides)).toBe(field);
  });
});

describe('expireIfDue', () => {
  it('expires a pending request at or after its expiry', () => {
    const request = open({ expiresAt: later(1_000) });
    expect(expireIfDue(request, later(999))).toBeUndefined();
    expect(expireIfDue(request, later(1_000))?.status).toBe('expired');
  });

  it('never expires a request without expiry, or one that is no longer pending', () => {
    const { expiresAt: _expiresAt, ...withoutExpiry } = open();
    expect(expireIfDue(withoutExpiry, later(10 ** 12))).toBeUndefined();
    expect(expireIfDue({ ...open(), status: 'approved' }, later(10 ** 12))).toBeUndefined();
  });
});

describe('decideApproval', () => {
  it.each([
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ] as const)('records %s by the deciding user', (decision, status) => {
    const result = decideApproval(
      open(),
      { decision, by: approver, note: '  ok for Friday  ' },
      later(5),
    );
    expect(result).toEqual({
      ok: true,
      value: { ...open(), status, decision: { by: approver, at: later(5), note: 'ok for Friday' } },
    });
  });

  it('drops an empty note', () => {
    const result = decideApproval(
      open(),
      { decision: 'approve', by: approver, note: '   ' },
      later(5),
    );
    expect(result.ok && result.value.decision).toEqual({ by: approver, at: later(5) });
  });

  it.each(['approved', 'rejected', 'expired', 'cancelled'] as const)(
    'refuses to decide a request that is already %s',
    (status) => {
      const result = decideApproval(
        { ...open(), status },
        { decision: 'approve', by: approver },
        later(5),
      );
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'CONFLICT',
        details: { status },
      });
    },
  );

  it('refuses to decide an expired request', () => {
    const result = decideApproval(
      open({ expiresAt: later(10) }),
      { decision: 'approve', by: approver },
      later(10),
    );
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'CONFLICT',
      message: 'Approval has expired',
    });
  });

  it('rejects an overlong note', () => {
    const result = decideApproval(
      open(),
      { decision: 'reject', by: approver, note: 'x'.repeat(MAX_NOTE_LENGTH + 1) },
      later(5),
    );
    expect(result.ok ? undefined : result.error.details?.['field']).toBe('note');
  });
});

describe('boundaries and error messages', () => {
  it.each<Partial<OpenApprovalInput>>([
    { subject: { type: 'a', id: 'b' } },
    { subject: { type: 'a'.repeat(100), id: 'b'.repeat(200) } },
    { requestedBy: { type: 'system', id: 'a'.repeat(200) } },
  ])('accepts boundary lengths %#', (overrides) => {
    expect(openApprovalRequest({ ...input, ...overrides }, id, now).ok).toBe(true);
  });

  it('accepts a payload of exactly the size limit, measured in UTF-8 bytes', () => {
    const overhead = Buffer.byteLength(JSON.stringify({ text: '' }), 'utf8');
    const exact = { text: 'ก'.repeat(Math.floor((MAX_PAYLOAD_BYTES - overhead) / 3)) };
    expect(openApprovalRequest({ ...input, payload: exact }, id, now).ok).toBe(true);
    const over = { text: 'ก'.repeat(Math.floor((MAX_PAYLOAD_BYTES - overhead) / 3) + 1) };
    expect(openApprovalRequest({ ...input, payload: over }, id, now).ok).toBe(false);
  });

  it.each<[Partial<OpenApprovalInput>, string]>([
    [{ kind: 'x' }, 'kind must be dotted lower snake case, e.g. content.publish'],
    [{ subject: { type: '', id: 'x' } }, 'subject type must be 1–100 and id 1–200 characters'],
    [
      { requestedBy: { type: 'agent', id: '' } },
      'requester must be a user, agent or system with a 1–200 character id',
    ],
    [{ expiresAt: now }, 'expiry must be in the future'],
    [
      { payload: { big: 'x'.repeat(MAX_PAYLOAD_BYTES) } },
      `payload exceeds ${String(MAX_PAYLOAD_BYTES)} bytes`,
    ],
  ])('explains invalid input %#', (overrides, message) => {
    const result = openApprovalRequest({ ...input, ...overrides }, id, now);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: `Invalid approval request: ${message}`,
    });
  });

  it.each(['approved', 'expired'] as const)('explains a conflict on an %s request', (status) => {
    const result = decideApproval(
      { ...open(), status },
      { decision: 'approve', by: approver },
      later(5),
    );
    expect(result.ok ? '' : result.error.message).toBe(`Approval is already ${status}`);
  });

  it('marks an expired decision attempt with status details', () => {
    const result = decideApproval(
      open({ expiresAt: later(10) }),
      { decision: 'approve', by: approver },
      later(10),
    );
    expect(result.ok ? undefined : result.error.details).toEqual({ status: 'expired' });
  });

  it('accepts a note of exactly the maximum length', () => {
    const result = decideApproval(
      open(),
      { decision: 'approve', by: approver, note: 'x'.repeat(MAX_NOTE_LENGTH) },
      later(5),
    );
    expect(result.ok && result.value.decision?.note).toHaveLength(MAX_NOTE_LENGTH);
  });
});
