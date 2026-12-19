import type { TenantId, UserId } from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkHeartbeat,
  checkHelperName,
  connectHelper,
  encodeHelperToken,
  hashHelperToken,
  HELPER_ONLINE_MS,
  HELPER_TOKEN_BYTES,
  isOnline,
  parseHelperToken,
  presenceOf,
  unknownHelper,
  type ProductionHelper,
  type ProductionHelperId,
} from './production-helper.js';

const NOW = new Date('2026-12-19T03:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const TENANT = '00000000-0000-7000-8000-00000000000a' as TenantId;
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- fixture UUID, not a credential
const USER = '00000000-0000-7000-8000-0000000000a1' as UserId;

const helper = (overrides: Partial<ProductionHelper> = {}): ProductionHelper => ({
  id: '00000000-0000-7000-8000-000000000101' as ProductionHelperId,
  tenantId: TENANT,
  name: 'Mac',
  createdBy: USER,
  createdAt: ago(60 * 60_000),
  lastSeenAt: ago(5_000),
  diskFreeGb: 120.5,
  running: 1,
  revokedAt: null,
  ...overrides,
});

describe('helper keys', () => {
  it('encodes 32 bytes as 43 url-safe characters that parse back', () => {
    const token = encodeHelperToken(new Uint8Array(HELPER_TOKEN_BYTES).fill(251));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(parseHelperToken(token)).toEqual({ ok: true, value: token });
  });

  it('refuses a key of any other length', () => {
    expect(() => encodeHelperToken(new Uint8Array(16))).toThrow(RangeError);
  });

  it.each(['', 'x'.repeat(42), 'x'.repeat(44), `${'x'.repeat(42)}=`, `${'x'.repeat(42)}+`])(
    'answers a malformed key %j like an unknown one',
    (raw) => {
      expect(parseHelperToken(raw)).toEqual({ ok: false, error: unknownHelper() });
    },
  );

  it('says nothing about why a key was refused', () => {
    expect(unknownHelper()).toMatchObject({ code: 'UNAUTHENTICATED', details: undefined });
  });

  it('hashes the key as lower-case hex SHA-256', () => {
    const token = encodeHelperToken(new Uint8Array(HELPER_TOKEN_BYTES));
    expect(hashHelperToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
  });
});

describe('checkHelperName', () => {
  it('trims a name and keeps up to 80 characters, counted as people see them', () => {
    expect(checkHelperName('  Mac ที่ออฟฟิศ  ')).toEqual({ ok: true, value: 'Mac ที่ออฟฟิศ' });
    expect(checkHelperName('😀'.repeat(80)).ok).toBe(true);
  });

  it.each(['', '   ', 'x'.repeat(81), 'Mac\nMini', 'Mac\u0007'])('refuses %j', (raw) => {
    const checked = checkHelperName(raw);
    expect(checked.ok).toBe(false);
    expect(!checked.ok && checked.error.details).toEqual({ reason: 'helper_name_invalid' });
  });
});

describe('checkHeartbeat', () => {
  it('keeps free disk to one decimal', () => {
    expect(checkHeartbeat({ running: 0, diskFreeGb: 12.34 })).toEqual({
      ok: true,
      value: { running: 0, diskFreeGb: 12.3 },
    });
    expect(checkHeartbeat({ running: 8, diskFreeGb: 0 })).toEqual({
      ok: true,
      value: { running: 8, diskFreeGb: 0 },
    });
  });

  it('stores more than the column holds as its largest value', () => {
    expect(checkHeartbeat({ running: 1, diskFreeGb: 100_000 })).toEqual({
      ok: true,
      value: { running: 1, diskFreeGb: 99_999.9 },
    });
  });

  it.each([
    { running: -1, diskFreeGb: 1 },
    { running: 9, diskFreeGb: 1 },
    { running: 1.5, diskFreeGb: 1 },
    { running: 1, diskFreeGb: -0.1 },
    { running: 1, diskFreeGb: 100_000.1 },
    { running: 1, diskFreeGb: Number.NaN },
    { running: 1, diskFreeGb: Number.POSITIVE_INFINITY },
  ])('refuses %o', (heartbeat) => {
    const checked = checkHeartbeat(heartbeat);
    expect(!checked.ok && checked.error.details).toEqual({ reason: 'heartbeat_invalid' });
  });
});

describe('connectHelper', () => {
  const command = {
    id: '00000000-0000-7000-8000-000000000102' as ProductionHelperId,
    tenantId: TENANT,
    by: USER,
    now: NOW,
  };

  it('starts a computer that has not asked yet', () => {
    expect(connectHelper({ ...command, name: ' Mac ' })).toEqual({
      ok: true,
      value: {
        id: command.id,
        tenantId: TENANT,
        name: 'Mac',
        createdBy: USER,
        createdAt: NOW,
        lastSeenAt: null,
        diskFreeGb: null,
        running: null,
        revokedAt: null,
      },
    });
  });

  it('refuses a name nobody can read', () => {
    expect(connectHelper({ ...command, name: '' }).ok).toBe(false);
  });
});

describe('presence', () => {
  it('is online up to 45 seconds after the helper asked', () => {
    expect(isOnline(helper({ lastSeenAt: ago(HELPER_ONLINE_MS) }), NOW)).toBe(true);
    expect(isOnline(helper({ lastSeenAt: ago(HELPER_ONLINE_MS + 1) }), NOW)).toBe(false);
    expect(isOnline(helper({ lastSeenAt: null }), NOW)).toBe(false);
    expect(isOnline(helper({ revokedAt: NOW }), NOW)).toBe(false);
  });

  it('counts a helper clock slightly ahead as now', () => {
    expect(isOnline(helper({ lastSeenAt: new Date(NOW.getTime() + 2_000) }), NOW)).toBe(true);
  });

  it('is offline with nothing to say when no computer ever asked', () => {
    expect(presenceOf([], NOW)).toEqual({ online: false, seen: null });
    expect(
      presenceOf([helper({ lastSeenAt: null, diskFreeGb: null, running: null })], NOW),
    ).toEqual({ online: false, seen: null });
  });

  it('reads the helper that asked last and leaves revoked ones out', () => {
    const older = helper({ lastSeenAt: ago(30_000), diskFreeGb: 50, running: 0 });
    const newer = helper({ lastSeenAt: ago(2_000), diskFreeGb: 9.5, running: 2 });
    const revoked = helper({ lastSeenAt: ago(1_000), revokedAt: ago(500), running: 8 });
    expect(presenceOf([older, newer, revoked], NOW)).toEqual({
      online: true,
      seen: { at: ago(2_000), diskFreeGb: 9.5, running: 2 },
    });
    expect(presenceOf([newer, older], NOW).seen?.at).toEqual(ago(2_000));
  });

  it('keeps what an offline computer said last', () => {
    expect(presenceOf([helper({ lastSeenAt: ago(60_000) })], NOW)).toEqual({
      online: false,
      seen: { at: ago(60_000), diskFreeGb: 120.5, running: 1 },
    });
  });
});
