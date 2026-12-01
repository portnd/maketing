import { ManualClock } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import { TEST_LOGIN_STATE_KEY } from '../../../test/fakes';
import { LOGIN_STATE_TTL_SECONDS, openLoginState, sealLoginState } from './login-state';

const STATE = { state: 's', nonce: 'n', codeVerifier: 'v'.repeat(43), returnTo: '/t/x' };
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64url');

describe('login state', () => {
  it('round-trips through the sealed cookie value', async () => {
    const clock = new ManualClock('2026-12-01T10:00:00Z');
    const sealed = await sealLoginState(STATE, TEST_LOGIN_STATE_KEY, clock);
    expect(sealed.split('.')).toHaveLength(5);
    expect(sealed).not.toContain('/t/x');
    expect(await openLoginState(sealed, TEST_LOGIN_STATE_KEY, clock)).toEqual(STATE);
  });

  it('rejects a value sealed with another key', async () => {
    const clock = new ManualClock('2026-12-01T10:00:00Z');
    const sealed = await sealLoginState(STATE, OTHER_KEY, clock);
    expect(await openLoginState(sealed, TEST_LOGIN_STATE_KEY, clock)).toBeUndefined();
  });

  it('rejects a tampered value', async () => {
    const clock = new ManualClock('2026-12-01T10:00:00Z');
    const sealed = await sealLoginState(STATE, TEST_LOGIN_STATE_KEY, clock);
    const parts = sealed.split('.');
    const ciphertext = parts[3] ?? '';
    parts[3] = `${ciphertext.slice(0, -2)}${ciphertext.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(await openLoginState(parts.join('.'), TEST_LOGIN_STATE_KEY, clock)).toBeUndefined();
  });

  it('expires after the login window', async () => {
    const clock = new ManualClock('2026-12-01T10:00:00Z');
    const sealed = await sealLoginState(STATE, TEST_LOGIN_STATE_KEY, clock);
    clock.advance((LOGIN_STATE_TTL_SECONDS - 1) * 1000);
    expect(await openLoginState(sealed, TEST_LOGIN_STATE_KEY, clock)).toEqual(STATE);
    clock.advance(2000);
    expect(await openLoginState(sealed, TEST_LOGIN_STATE_KEY, clock)).toBeUndefined();
  });

  it.each([undefined, '', 'not-a-jwe', 'a.b.c.d.e'])('rejects %j', async (value) => {
    const clock = new ManualClock('2026-12-01T10:00:00Z');
    expect(await openLoginState(value, TEST_LOGIN_STATE_KEY, clock)).toBeUndefined();
  });
});
