import type { SessionTokens } from '../src/server/session/session-store';
import type { SessionKeyValue } from '../src/server/session/session-store';
import type {
  CompletedLogin,
  IdentityProvider,
  LoginChecks,
  LoginStart,
} from '../src/server/auth/identity-provider';
import type { Clock } from '@agency-os/kernel';

/** An in-memory stand-in for Valkey that honours TTLs against an injected clock. */
export class InMemoryKeyValue implements SessionKeyValue {
  readonly entries = new Map<string, { value: string; expiresAt: number }>();
  readonly #clock: Clock;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  get(key: string): Promise<string | undefined> {
    const entry = this.entries.get(key);
    if (entry === undefined || entry.expiresAt <= this.#clock.now().getTime()) {
      this.entries.delete(key);
      return Promise.resolve(undefined);
    }
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.entries.set(key, { value, expiresAt: this.#clock.now().getTime() + ttlSeconds * 1000 });
    return Promise.resolve();
  }

  async setIfAbsent(key: string, value: string, ttlMilliseconds: number): Promise<boolean> {
    if ((await this.get(key)) !== undefined) return false;
    this.entries.set(key, { value, expiresAt: this.#clock.now().getTime() + ttlMilliseconds });
    return true;
  }

  delete(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  /** The TTL left on a key, in seconds (for assertions). */
  ttlSeconds(key: string): number | undefined {
    const entry = this.entries.get(key);
    return entry === undefined ? undefined : (entry.expiresAt - this.#clock.now().getTime()) / 1000;
  }
}

export function tokens(overrides: Partial<SessionTokens> = {}): SessionTokens {
  return {
    accessToken: 'access-1',
    accessTokenExpiresAt: Date.parse('2026-12-01T10:05:00Z'),
    refreshToken: 'refresh-1',
    idToken: 'id-1',
    ...overrides,
  };
}

/** A scripted identity provider that records what it was asked. */
export class FakeIdentityProvider implements IdentityProvider {
  readonly refreshCalls: string[] = [];
  readonly completeCalls: { url: URL; checks: LoginChecks }[] = [];
  readonly logoutCalls: { idToken: string | undefined; afterLogout: URL }[] = [];
  refreshResult: () => Promise<SessionTokens> = () =>
    Promise.resolve(tokens({ accessToken: 'access-2', refreshToken: 'refresh-2' }));
  completeResult: () => Promise<CompletedLogin> = () =>
    Promise.resolve({ subject: 'user-sub', tokens: tokens() });
  logoutResult: (afterLogout: URL) => Promise<URL> = (afterLogout) =>
    Promise.resolve(
      new URL(
        `https://login.example/logout?post_logout_redirect_uri=${encodeURIComponent(afterLogout.href)}`,
      ),
    );

  startLogin(): Promise<LoginStart> {
    return Promise.resolve({
      authorizationUrl: new URL('https://login.example/auth?client_id=console'),
      state: 'state-1',
      nonce: 'nonce-1',
      codeVerifier: 'v'.repeat(43),
    });
  }

  completeLogin(url: URL, checks: LoginChecks): Promise<CompletedLogin> {
    this.completeCalls.push({ url, checks });
    return this.completeResult();
  }

  refresh(refreshToken: string): Promise<SessionTokens> {
    this.refreshCalls.push(refreshToken);
    return this.refreshResult();
  }

  logoutUrl(idToken: string | undefined, afterLogout: URL): Promise<URL> {
    this.logoutCalls.push({ idToken, afterLogout });
    return this.logoutResult(afterLogout);
  }
}

/** 32 zero bytes, base64url: a valid login-state key for tests. */
export const TEST_LOGIN_STATE_KEY = Buffer.alloc(32, 7).toString('base64url');
