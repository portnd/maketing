import 'server-only';
import { readProcessEnvironment } from '@agency-os/config';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { createApiClient, type ApiClient, type Me, type Membership } from './api/client';
import { ApiProblem } from './api/problem';
import { sessionCookie } from './auth/cookies';
import { REQUESTED_PATH_HEADER } from './requested-path';
import { buildRuntime, type ConsoleRuntime } from './runtime';
import { activeSession } from './session/active-session';
import type { Session } from './session/session-store';

// Kept on globalThis so development hot reloads reuse one Valkey connection.
const holder = globalThis as typeof globalThis & { __agencyOsConsole?: ConsoleRuntime };

export function runtime(): ConsoleRuntime {
  holder.__agencyOsConsole ??= buildRuntime(readProcessEnvironment());
  return holder.__agencyOsConsole;
}

/** The signed-in user's session for this request (deduplicated across one render). */
export const currentSession = cache(async (): Promise<Session | undefined> => {
  // Reading cookies first marks the page as per-request, so Next.js never prerenders it at
  // build time (when there is no configuration and no user).
  const jar = await cookies();
  const rt = runtime();
  const sessionId = jar.get(sessionCookie(rt.config).name)?.value;
  return activeSession(sessionId, rt);
});

/**
 * Where to send the user to sign in. Returns to the page they asked for (set by the proxy), or to
 * `fallback` for requests the proxy did not see.
 */
async function loginUrl(fallback: string): Promise<string> {
  const requested = (await headers()).get(REQUESTED_PATH_HEADER) ?? fallback;
  return `/auth/login?returnTo=${encodeURIComponent(requested)}`;
}

/**
 * An API client for the signed-in user, or a redirect to sign in. `returnTo` is where to come
 * back to afterwards (a same-origin path; the login flow validates it again).
 */
export async function requireApi(returnTo: string): Promise<ApiClient> {
  const session = await currentSession();
  if (session === undefined) redirect(await loginUrl(returnTo));
  return createApiClient({ baseUrl: runtime().config.API_URL, accessToken: session.accessToken });
}

/** The same client for a route that answers 401 itself instead of sending the browser to sign in. */
export async function optionalApi(): Promise<ApiClient | undefined> {
  const session = await currentSession();
  return session === undefined
    ? undefined
    : createApiClient({ baseUrl: runtime().config.API_URL, accessToken: session.accessToken });
}

/**
 * Runs a page's API read. 404 shows the not-found page and 401 (a token the API no longer
 * accepts) signs in again; anything else reaches the route's error boundary.
 */
export async function load<T>(returnTo: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 404) notFound();
    if (error instanceof ApiProblem && error.status === 401) redirect(await loginUrl(returnTo));
    throw error;
  }
}

/** The signed-in user and their memberships, read once per request (layouts and pages share it). */
export const currentMe = cache(async (): Promise<Me> => {
  const api = await requireApi('/');
  return load('/', () => api.me());
});

/** The user's membership of a tenant, or the not-found page for a tenant they do not belong to. */
export async function membershipOf(tenantId: string): Promise<Membership> {
  const me = await currentMe();
  const membership = me.memberships.find((item) => item.tenantId === tenantId);
  if (membership === undefined) notFound();
  return membership;
}
