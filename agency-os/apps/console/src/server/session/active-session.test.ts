import { ManualClock } from '@agency-os/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeIdentityProvider, InMemoryKeyValue, tokens } from '../../../test/fakes';
import { activeSession, REFRESH_MARGIN_MS } from './active-session';
import { SessionStore } from './session-store';

const NOW = Date.parse('2026-12-01T10:00:00Z');

describe('activeSession', () => {
  let clock: ManualClock;
  let store: SessionStore;
  let idp: FakeIdentityProvider;
  const noWait = () => Promise.resolve();

  beforeEach(() => {
    clock = new ManualClock(new Date(NOW));
    store = new SessionStore(new InMemoryKeyValue(clock), clock, {
      idleSeconds: 1800,
      absoluteSeconds: 36_000,
    });
    idp = new FakeIdentityProvider();
  });

  const deps = () => ({ store, identityProvider: idp, clock, sleep: noWait });

  it('is signed out without a cookie or with an unknown session', async () => {
    expect(await activeSession(undefined, deps())).toBeUndefined();
    expect(await activeSession('B'.repeat(43), deps())).toBeUndefined();
  });

  it('returns a session whose access token is still fresh without refreshing', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW + 5 * 60_000 }));
    expect((await activeSession(id, deps()))?.accessToken).toBe('access-1');
    expect(idp.refreshCalls).toEqual([]);
  });

  it('refreshes a token that expires within the margin and stores the new tokens', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW + REFRESH_MARGIN_MS }));
    idp.refreshResult = () =>
      Promise.resolve(
        tokens({
          accessToken: 'access-2',
          accessTokenExpiresAt: NOW + 300_000,
          refreshToken: 'refresh-2',
        }),
      );
    const session = await activeSession(id, deps());
    expect(idp.refreshCalls).toEqual(['refresh-1']);
    expect(session?.accessToken).toBe('access-2');
    expect((await store.read(id))?.refreshToken).toBe('refresh-2');
    // The lock is released afterwards.
    expect(await store.acquireRefreshLock(id)).toBe(true);
  });

  it('signs the user out when the identity provider refuses the refresh', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW }));
    idp.refreshResult = () => Promise.reject(new Error('invalid_grant'));
    expect(await activeSession(id, deps())).toBeUndefined();
    expect(await store.read(id)).toBeUndefined();
    expect(await store.acquireRefreshLock(id)).toBe(true);
  });

  it('signs the user out when there is no refresh token to use', async () => {
    const id = await store.create(
      'u',
      tokens({ accessTokenExpiresAt: NOW, refreshToken: undefined }),
    );
    expect(await activeSession(id, deps())).toBeUndefined();
    expect(await store.read(id)).toBeUndefined();
  });

  it('waits for a concurrent refresh instead of reusing the refresh token', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW }));
    expect(await store.acquireRefreshLock(id)).toBe(true);
    let waited = 0;
    const sleep = async () => {
      waited += 1;
      if (waited === 3) {
        await store.replaceTokens(
          id,
          tokens({ accessToken: 'access-2', accessTokenExpiresAt: NOW + 300_000 }),
        );
      }
    };
    const session = await activeSession(id, { ...deps(), sleep });
    expect(session?.accessToken).toBe('access-2');
    expect(idp.refreshCalls).toEqual([]);
    expect(waited).toBe(3);
  });

  it('gives up waiting when the other refresh never lands', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW }));
    await store.acquireRefreshLock(id);
    expect(await activeSession(id, deps())).toBeUndefined();
    expect(idp.refreshCalls).toEqual([]);
  });

  it('stops waiting when the session ends during the other refresh', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW }));
    await store.acquireRefreshLock(id);
    const sleep = async () => {
      await store.destroy(id);
    };
    expect(await activeSession(id, { ...deps(), sleep })).toBeUndefined();
  });

  it('waits with a real timer by default', async () => {
    const id = await store.create('u', tokens({ accessTokenExpiresAt: NOW }));
    await store.acquireRefreshLock(id);
    setTimeout(() => {
      void store.replaceTokens(
        id,
        tokens({ accessToken: 'access-3', accessTokenExpiresAt: NOW + 300_000 }),
      );
    }, 50);
    const { sleep: _omit, ...withoutSleep } = deps();
    expect((await activeSession(id, withoutSleep))?.accessToken).toBe('access-3');
  });
});
