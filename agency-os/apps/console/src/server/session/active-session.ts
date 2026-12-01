import type { Clock } from '@agency-os/kernel';
import type { IdentityProvider } from '../auth/identity-provider';
import type { Session, SessionStore } from './session-store';

export interface ActiveSessionDeps {
  readonly store: SessionStore;
  readonly identityProvider: IdentityProvider;
  readonly clock: Clock;
  /** Test seam for waiting on another request's refresh. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/** Refresh this long before the access token expires, so an API call never carries a dead one. */
export const REFRESH_MARGIN_MS = 30_000;
const WAIT_STEP_MS = 100;
const WAIT_STEPS = 50;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isFresh(session: Session, now: number): boolean {
  return session.accessTokenExpiresAt - now > REFRESH_MARGIN_MS;
}

/**
 * The session behind a cookie, with an access token that is valid for at least
 * {@link REFRESH_MARGIN_MS}. Undefined means "signed out": no cookie, an unknown or expired
 * session, or a refresh the identity provider refused (the session is then destroyed).
 *
 * Keycloak rotates refresh tokens and rejects a reused one, so only one request per session
 * refreshes; concurrent requests wait for its result instead of racing it.
 */
export async function activeSession(
  sessionId: string | undefined,
  deps: ActiveSessionDeps,
): Promise<Session | undefined> {
  if (sessionId === undefined) return undefined;
  const session = await deps.store.read(sessionId);
  if (session === undefined) return undefined;
  if (isFresh(session, deps.clock.now().getTime())) return session;

  if (session.refreshToken === undefined) {
    await deps.store.destroy(sessionId);
    return undefined;
  }

  if (await deps.store.acquireRefreshLock(sessionId)) {
    try {
      const tokens = await deps.identityProvider.refresh(session.refreshToken);
      return await deps.store.replaceTokens(sessionId, tokens);
    } catch {
      // Revoked, expired or reused refresh token, or the SSO session ended: sign out.
      await deps.store.destroy(sessionId);
      return undefined;
    } finally {
      await deps.store.releaseRefreshLock(sessionId);
    }
  }

  const sleep = deps.sleep ?? defaultSleep;
  for (let step = 0; step < WAIT_STEPS; step += 1) {
    await sleep(WAIT_STEP_MS);
    const current = await deps.store.read(sessionId);
    if (current === undefined) return undefined;
    if (isFresh(current, deps.clock.now().getTime())) return current;
  }
  return undefined;
}
