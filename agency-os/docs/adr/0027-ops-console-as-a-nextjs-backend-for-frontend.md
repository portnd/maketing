# 0027. Ops Console as a Next.js backend-for-frontend, with server-side sessions

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN A17, §17; ENGINEERING_STANDARDS §5, §6; ADR
  [0024](0024-brand-brain-http-api-authorization-and-erasure.md),
  [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md)

## Context

Agency OS has an API, background workers and a login system, but no screen. The founder can sign
in to Keycloak and then has nothing to use. The features already built (brands, Brand Brain
documents, search, profile drafts, AI profile extraction, approvals) are reachable only with a
bearer token and an HTTP client.

The Ops Console (`apps/console`) is the agency team's web application. Its first version gives
those features a screen; later sprints add pages as engines ship. It must meet ASVS L2 overall
and L3 for authentication and session management (ENGINEERING_STANDARDS §5).

The main design question is where OAuth tokens live. A single-page app that keeps access and
refresh tokens in the browser exposes them to any script that runs on the page (XSS, a
compromised dependency, a browser extension). The IETF's guidance for browser-based apps ranks a
backend-for-frontend (BFF) as the most secure pattern: the browser holds only an opaque,
HttpOnly session cookie, and tokens stay on the server.

## Decision

### 1. Next.js (App Router) as the BFF

- **Stack (A17):** Next.js 16, React 19, TypeScript strict, Tailwind CSS 4. UI components follow
  shadcn/ui conventions and are written into the repository as they are needed.
- **Rendering:** pages are React Server Components that call the API on the server. Changes go
  through Server Actions. No page calls the API from the browser, so the API needs no CORS and
  the browser never sees a token.
- **Language:** the interface is Thai. Code and identifiers stay English.

### 2. Sign-in: confidential OIDC client, authorization code + PKCE

- **A new Keycloak client, `agency-os-console`:**
  - confidential, with a client secret kept on the server;
  - standard flow only;
  - PKCE S256, `state` and `nonce`;
  - redirect URIs limited to `https://app.agency.how.co.th/auth/callback` and the local dev
    origin.
- **The public `agency-os-web` client is deleted.** It is no longer needed.
- **Library:** `openid-client` (certified OpenID relying party) does discovery, the code
  exchange, ID-token validation and the refresh grant.
- **Login state:** `state`, `nonce`, the PKCE verifier and the return path live in a short-lived
  (10 min), encrypted, HttpOnly cookie that is bound to the callback path and deleted after one
  use.
- **Return path:** accepted only if it is a same-origin path, which blocks open redirects.

### 3. Sessions: opaque cookie, state in Valkey

- **Cookie:** `__Host-aos_session` (Secure, HttpOnly, SameSite=Lax, Path=/, no Domain), holding
  256 random bits.
- **Storage:** Valkey stores the session under the SHA-256 of that value, so a copy of Valkey
  holds no usable cookies.
- **What the session holds:** the user's subject, the access token with its expiry, the refresh
  token, the ID token (for logout), the creation time and the last-seen time.
- **Lifetimes:**
  - idle timeout 30 minutes and absolute lifetime 10 hours, the same as the realm's SSO
    session;
  - a new session id at every sign-in (no fixation).
- **Refresh:** the access token is refreshed on the server shortly before it expires. If refresh
  fails, the session is destroyed and the user signs in again.
- **Logout:**
  - a POST deletes the session, clears the cookie and redirects to Keycloak's end-session
    endpoint with `id_token_hint`, which ends the SSO session too;
  - a GET to `/auth/logout` does nothing.
- **Valkey access:** a dedicated Valkey ACL user may touch only `console:*` keys.

### 4. Calling the API

- **Client:** the console calls the API's internal URL with `Authorization: Bearer <access token>`.
  The API stays the only place that authorizes. The console's checks only hide what a user
  cannot do; they never replace the API's checks.
- **Types:** the client is typed from `apps/api/openapi.json` (`openapi-typescript` +
  `openapi-fetch`).
- **Drift check:** a check script fails CI when the generated types no longer match the API.
- **Errors:** API problem responses (RFC 9457) become Thai messages. Raw API errors and stack
  traces are never shown.

### 5. Browser-side protections

- **CSRF:** Server Actions accept only requests whose `Origin` matches the console's own origin,
  which Next.js checks, together with `serverActions.allowedOrigins`. The SameSite=Lax cookie
  adds a second layer. Logout is POST-only.
- **CSP and headers:**
  - a strict Content Security Policy with a per-request nonce, `frame-ancestors 'none'` and no
    `unsafe-eval`;
  - `Referrer-Policy: same-origin`, `X-Content-Type-Options: nosniff` and a restrictive
    `Permissions-Policy`;
  - HSTS is set by the edge proxy.
- **Untrusted text:** document text and model output are rendered as text, never as HTML.

### 6. Tests

- **Unit (Vitest):** configuration, the session store, the login and callback logic,
  return-path validation, the API client's error mapping, formatters, and every Server Action's
  input validation.
- **Component (Testing Library, jsdom):** interactive client components (forms, confirmation
  dialogs).
- **Integration:** the session store against a real Valkey (Testcontainers).
- **End-to-end (Playwright):** sign in through Keycloak, create a brand, add a document, see it in
  the list, delete it, sign out. It runs against the local Docker stack (Postgres, Valkey,
  Keycloak with a development realm, API, console).
- **Coverage:** the same thresholds as the other apps (90%). Generated types and framework entry
  files are excluded.

## Alternatives considered

- **SPA with tokens in the browser (public client + PKCE):**
  - **Pros:** simplest to build.
  - **Why not chosen:** tokens are exposed to XSS and to compromised scripts, and refresh tokens
    in the browser are the highest-value thing an attacker can steal.
- **Encrypted cookie holding the tokens (stateless session):**
  - **Pros:** no server store.
  - **Why not chosen:** Keycloak's tokens together exceed the 4 KB cookie limit, and a stateless
    session cannot be revoked before it expires.
- **Auth.js / NextAuth:**
  - **Pros:** less code.
  - **Why not chosen:** a large dependency whose defaults store tokens in a JWT cookie (the
    previous point). `openid-client` is smaller, certified, and does only the protocol.
- **A separate SPA served by the API:**
  - **Why not chosen:** it mixes concerns in the API, and A17 already chose Next.js.

## Consequences

- **Positive:**
  - tokens never reach the browser, and sessions can be revoked immediately;
  - the API stays the single place that authorizes;
  - each new engine adds pages on the same foundation.
- **Negative:**
  - the console is a server we run, and sessions depend on Valkey being up;
  - Server Components that call the API on every request make page speed depend on the API.
    API read endpoints are budgeted at a p95 of 200 ms.
- **Stage 0:**
  - the console runs in the stage 0 Compose project behind the shared Caddy at
    `app.agency.how.co.th`, with a Valkey ACL user;
  - the same rule as the rest of stage 0 applies: no real client personal data.

## Revisit triggers

- Client users (the Client Portal) need different session rules or a separate login realm.
- Load makes per-request API calls from Server Components too slow (add caching per user and
  tenant, never shared between users).
