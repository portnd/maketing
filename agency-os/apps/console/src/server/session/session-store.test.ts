import { createHash } from 'node:crypto';
import { ManualClock } from '@agency-os/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValue, tokens } from '../../../test/fakes';
import { SessionStore } from './session-store';

const SESSION_ID = 'A'.repeat(43);
const keyOf = (id: string) => `console:session:${createHash('sha256').update(id).digest('hex')}`;

describe('SessionStore', () => {
  let clock: ManualClock;
  let kv: InMemoryKeyValue;
  let store: SessionStore;

  beforeEach(() => {
    clock = new ManualClock('2026-12-01T10:00:00Z');
    kv = new InMemoryKeyValue(clock);
    store = new SessionStore(kv, clock, {
      idleSeconds: 1800,
      absoluteSeconds: 36_000,
      newSessionId: () => SESSION_ID,
    });
  });

  it('creates a session and reads it back with its tokens and subject', async () => {
    const id = await store.create('user-1', tokens());
    expect(id).toBe(SESSION_ID);
    expect(await store.read(id)).toEqual({
      ...tokens(),
      subject: 'user-1',
      createdAt: Date.parse('2026-12-01T10:00:00Z'),
      lastSeenAt: Date.parse('2026-12-01T10:00:00Z'),
    });
  });

  it('stores only a hash of the session id, never the id itself', async () => {
    await store.create('user-1', tokens());
    expect([...kv.entries.keys()]).toEqual([keyOf(SESSION_ID)]);
    expect([...kv.entries.keys()].join()).not.toContain(SESSION_ID);
  });

  it('generates 43-character base64url ids by default, different every time', async () => {
    const real = new SessionStore(kv, clock, { idleSeconds: 60, absoluteSeconds: 120 });
    const first = await real.create('u', tokens());
    const second = await real.create('u', tokens());
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
  });

  it('expires a session left idle for the idle timeout', async () => {
    const id = await store.create('user-1', tokens());
    clock.advance(1800 * 1000);
    expect(await store.read(id)).toBeUndefined();
    expect(kv.entries.size).toBe(0);
  });

  it('keeps an active session alive past the idle timeout', async () => {
    const id = await store.create('user-1', tokens());
    for (let minute = 0; minute < 90; minute += 20) {
      clock.advance(20 * 60 * 1000);
      expect(await store.read(id)).toBeDefined();
    }
  });

  it('ends a session at its absolute lifetime even when active', async () => {
    const short = new SessionStore(kv, clock, {
      idleSeconds: 1800,
      absoluteSeconds: 3600,
      newSessionId: () => SESSION_ID,
    });
    const id = await short.create('user-1', tokens());
    for (let step = 0; step < 2; step += 1) {
      clock.advance(20 * 60 * 1000);
      expect(await short.read(id)).toBeDefined();
    }
    clock.advance(20 * 60 * 1000 - 1);
    expect(await short.read(id)).toBeDefined();
    clock.advance(1);
    expect(await short.read(id)).toBeUndefined();
  });

  it('caps the stored TTL at the time left before the absolute lifetime', async () => {
    const short = new SessionStore(kv, clock, {
      idleSeconds: 1800,
      absoluteSeconds: 2000,
      newSessionId: () => SESSION_ID,
    });
    await short.create('user-1', tokens());
    expect(kv.ttlSeconds(keyOf(SESSION_ID))).toBe(1800);
    clock.advance(1000 * 1000);
    await short.read(SESSION_ID);
    expect(kv.ttlSeconds(keyOf(SESSION_ID))).toBe(1000);
  });

  it('touches the session at most once a minute', async () => {
    const id = await store.create('user-1', tokens());
    clock.advance(30_000);
    expect((await store.read(id))?.lastSeenAt).toBe(Date.parse('2026-12-01T10:00:00Z'));
    clock.advance(30_000);
    expect((await store.read(id))?.lastSeenAt).toBe(Date.parse('2026-12-01T10:01:00Z'));
  });

  it.each([
    ['too short', 'abc'],
    ['too long', 'A'.repeat(44)],
    ['outside base64url', `${'A'.repeat(42)}+`],
    ['empty', ''],
  ])('treats a malformed id (%s) as no session without touching the store', async (_case, id) => {
    await store.create('user-1', tokens());
    expect(await store.read(id)).toBeUndefined();
    await store.destroy(id);
    expect(kv.entries.size).toBe(1);
  });

  it.each([
    ['not JSON', '{nope'],
    ['missing fields', JSON.stringify({ subject: 'x' })],
    ['wrong types', JSON.stringify({ ...tokens(), subject: 1, createdAt: 0, lastSeenAt: 0 })],
  ])('discards stored data that is %s', async (_case, raw) => {
    await kv.set(keyOf(SESSION_ID), raw, 60);
    expect(await store.read(SESSION_ID)).toBeUndefined();
    expect(kv.entries.size).toBe(0);
  });

  it('replaces tokens and keeps ones the refresh did not rotate', async () => {
    const id = await store.create('user-1', tokens());
    clock.advance(5000);
    const updated = await store.replaceTokens(id, {
      accessToken: 'access-2',
      accessTokenExpiresAt: 99,
      refreshToken: undefined,
      idToken: undefined,
    });
    expect(updated).toMatchObject({
      accessToken: 'access-2',
      accessTokenExpiresAt: 99,
      refreshToken: 'refresh-1',
      idToken: 'id-1',
      lastSeenAt: Date.parse('2026-12-01T10:00:05Z'),
    });
    expect(await store.read(id)).toMatchObject({ accessToken: 'access-2' });
  });

  it('does not resurrect a session that ended before its tokens were replaced', async () => {
    expect(await store.replaceTokens(SESSION_ID, tokens())).toBeUndefined();
    expect(kv.entries.size).toBe(0);
  });

  it('destroys a session immediately', async () => {
    const id = await store.create('user-1', tokens());
    await store.destroy(id);
    expect(await store.read(id)).toBeUndefined();
  });

  it('grants the refresh lock to one caller until it is released or expires', async () => {
    expect(await store.acquireRefreshLock(SESSION_ID)).toBe(true);
    expect(await store.acquireRefreshLock(SESSION_ID)).toBe(false);
    await store.releaseRefreshLock(SESSION_ID);
    expect(await store.acquireRefreshLock(SESSION_ID)).toBe(true);
    clock.advance(10_000);
    expect(await store.acquireRefreshLock(SESSION_ID)).toBe(true);
  });
});
