import type { Clock } from '@agency-os/kernel';
import { callbackUrl, type ConsoleConfig } from '../config';
import type { SessionStore } from '../session/session-store';
import { loginCookie, sessionCookie, type CookieSpec } from './cookies';
import type { IdentityProvider } from './identity-provider';
import { openLoginState, sealLoginState } from './login-state';
import { safeReturnTo } from './return-to';

export interface AuthDeps {
  readonly config: Pick<ConsoleConfig, 'APP_URL' | 'LOGIN_STATE_KEY'>;
  readonly store: SessionStore;
  readonly identityProvider: IdentityProvider;
  readonly clock: Clock;
}

/** What a route handler must do: set or clear cookies, then redirect. */
export interface FlowResult {
  readonly location: string;
  readonly status: 302 | 303;
  readonly setCookies: readonly { readonly spec: CookieSpec; readonly value: string }[];
  readonly clearCookies: readonly CookieSpec[];
}

/** Why sign-in did not complete; shown on /auth/error in Thai. */
export type LoginFailure = 'expired' | 'denied' | 'failed';

function errorPage(config: AuthDeps['config'], reason: LoginFailure): string {
  const url = new URL('/auth/error', config.APP_URL);
  url.searchParams.set('reason', reason);
  return url.href;
}

/** GET /auth/login: remember the checks in a sealed cookie and send the browser to Keycloak. */
export async function beginLogin(
  deps: AuthDeps,
  returnToParam: string | null,
): Promise<FlowResult> {
  const start = await deps.identityProvider.startLogin();
  const sealed = await sealLoginState(
    {
      state: start.state,
      nonce: start.nonce,
      codeVerifier: start.codeVerifier,
      returnTo: safeReturnTo(returnToParam),
    },
    deps.config.LOGIN_STATE_KEY.reveal(),
    deps.clock,
  );
  return {
    location: start.authorizationUrl.href,
    status: 302,
    setCookies: [{ spec: loginCookie(deps.config), value: sealed }],
    clearCookies: [],
  };
}

export interface CallbackInput {
  /** The query string Keycloak redirected back with. */
  readonly search: URLSearchParams;
  readonly loginCookieValue: string | undefined;
  readonly currentSessionId: string | undefined;
}

/**
 * GET /auth/callback: check state, nonce and PKCE through the identity provider, then start a
 * new session (a new id every time, so a planted id is never upgraded) and end any old one.
 * The login cookie is single-use: it is cleared whatever the outcome.
 */
export async function completeLogin(deps: AuthDeps, input: CallbackInput): Promise<FlowResult> {
  const clearLogin = [loginCookie(deps.config)];
  const fail = (reason: LoginFailure): FlowResult => ({
    location: errorPage(deps.config, reason),
    status: 302,
    setCookies: [],
    clearCookies: clearLogin,
  });

  const state = await openLoginState(
    input.loginCookieValue,
    deps.config.LOGIN_STATE_KEY.reveal(),
    deps.clock,
  );
  if (state === undefined) return fail('expired');
  if (input.search.has('error')) return fail('denied');

  // openid-client compares this URL with the redirect URI it sent, so rebuild it from the
  // configured origin, not from the Host header the request happened to arrive with.
  const redirectedTo = callbackUrl(deps.config);
  redirectedTo.search = input.search.toString();

  let login;
  try {
    login = await deps.identityProvider.completeLogin(redirectedTo, state);
  } catch {
    return fail('failed');
  }

  if (input.currentSessionId !== undefined) await deps.store.destroy(input.currentSessionId);
  const sessionId = await deps.store.create(login.subject, login.tokens);
  return {
    location: new URL(state.returnTo, deps.config.APP_URL).href,
    status: 302,
    setCookies: [{ spec: sessionCookie(deps.config), value: sessionId }],
    clearCookies: clearLogin,
  };
}

/**
 * POST /auth/logout: end the console session, then send the browser to Keycloak's end-session
 * endpoint so the single sign-on session ends too. 303 turns the POST into a GET.
 */
export async function logout(
  deps: AuthDeps,
  currentSessionId: string | undefined,
): Promise<FlowResult> {
  let idToken: string | undefined;
  if (currentSessionId !== undefined) {
    idToken = (await deps.store.read(currentSessionId))?.idToken;
    await deps.store.destroy(currentSessionId);
  }
  const afterLogout = new URL('/auth/signed-out', deps.config.APP_URL);
  let location = afterLogout.href;
  try {
    location = (await deps.identityProvider.logoutUrl(idToken, afterLogout)).href;
  } catch {
    // Keycloak unreachable: the console session is gone anyway; its SSO session times out.
  }
  return { location, status: 303, setCookies: [], clearCookies: [sessionCookie(deps.config)] };
}
