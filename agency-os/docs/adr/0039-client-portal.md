# 0039. Client Portal v1: a client area in the console's BFF, permissions from the API

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §3, §4.1, §4.4, §6 W12, §8.2; ENGINEERING_STANDARDS §2, §5, §6, §7;
  ADR [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md),
  [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md),
  [0034](0034-reporting-engine.md), [0032](0032-booking-engine.md),
  [0036](0036-b2b-pipeline.md), [0037](0037-content-engine.md).

## Context

W12 asks for a Client Portal v1: a dashboard, approving work, seeing the pipeline and bookings,
and downloading reports (§6). §8.2 asks for "a dashboard the client opens through a link that
requires login". Clients sign off content and proposals (§4.4: L1 content, L2 outreach) and want
to see results and bookings (§3).

What exists on main: the API with its deny-by-default permission matrix and three client roles
(`client_admin`, `client_approver`, `client_viewer`); the Ops Console (ADR 0027), a Next.js BFF
that keeps tokens on the server with sessions in Valkey and Keycloak login; and the endpoints
the portal needs (weekly summary and anomalies, marketing-daily, bookings, pipeline forecast,
content and pipeline approvals with their own decision routes).

ACTION_PLAN §4.1 drew `apps/portal` as a separate app. The client's pages are a small subset of
the console's reads, behind the same identity provider and the same API.

## Decision

### 1. A client area in the console app, not a separate app

The portal lives in `apps/console` under `/portal/t/{tenantId}/…`, with its own layout and
navigation: narrow, large type, sections a client reads (ภาพรวม, รออนุมัติ, การจอง, รายงาน).
It reuses the BFF unchanged: the same Keycloak client, OIDC flow, session cookie, Valkey session
store, CSP and security headers, and the same API client with the user's token.

- **Landing:** after sign-in `/` sends a user with one tenant to their own area: the portal for
  a client role, the console otherwise. A user with several tenants picks one, and each opens in
  the right area.
- **The console is the agency's workspace:** its tenant layout sends a client role to the
  portal. This is routing, not security: the API authorizes every call either way.
- **Staff preview:** the console header ("มุมมองลูกค้า") and each brand ("ดูแบรนด์นี้ในมุมมอง
  ลูกค้า") link to the portal. Staff see it with **their own** permissions, under a banner that
  says so; it is not impersonation (that would need token exchange and its own audit design).

### 2. The API decides; the portal only hides

- **No grant changes.** Every portal page and action maps to a permission the client roles
  already hold, for the reasons recorded in `apps/api/src/auth/permissions.ts` (ADR 0024, 0028,
  0032, 0034, 0036, 0037):

  | Portal                                              | Permission         | Client roles            |
  | --------------------------------------------------- | ------------------ | ----------------------- |
  | Home numbers, anomalies (read-only), reports, CSV   | `analytics.read`   | admin, approver, viewer |
  | Bookings list (no personal data)                    | `booking.read`     | admin, approver, viewer |
  | Confirm / cancel a booking                          | `booking.write`    | admin                   |
  | Pipeline headline; outreach and proposals to review | `pipeline.read`    | admin, approver, viewer |
  | Content to review                                   | `content.read`     | admin, approver, viewer |
  | Approve / request changes: content                  | `content.approve`  | admin, approver         |
  | Approve / request changes: outreach, proposals      | `pipeline.approve` | admin, approver         |

  Acknowledging an anomaly (`analytics.manage`) stays in the console; customers' personal data
  (`booking.customer.read`) is never shown in the portal. A test in `permissions.test.ts`
  ("client portal capabilities") pins these grants, so changing what a client sees is a
  decision, not a side effect.

- **`GET /v1/me` returns each membership's `permissions`** (from the same table the API
  enforces). The portal decides what to show from it, never from a copy of the role table, and
  asks the API only for what the user may read, so a viewer never meets a refusal.
- **Decisions go through the modules' own routes:** content through `…/content/items/{id}/approve`
  and `…/request-changes` (`content.approve`); outreach and proposals through
  `…/pipeline/outreach|proposals/{id}/decision` (`pipeline.approve`). The generic approvals
  decision is never used for these kinds (the API refuses it anyway, `moduleDecidedKinds`).
  "ขอให้แก้ไข" on a pipeline item is the module's `reject` with the comment as its note: the
  item closes and the team drafts a new one (ADR 0036), which the client reviews again. A
  comment is required for changes, checked in the form and again on the server.

### 3. Report downloads are built in the BFF

`…/reports/export/weekly?week=` and `…/reports/export/daily?from=&to=` are GET route handlers
that read the API with the session's token and write CSV:

- **UTF-8 with a byte-order mark** (Excel shows Thai), RFC 4180 quoting, CRLF.
- **CSV injection:** a text cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading
  apostrophe. Numbers stay numbers (a negative change is still summable).
- Money in the currency's main unit, changes to one decimal, metric names as on the page.
- The daily range is bounded before the API sees it (at most 366 days, ending by today; a bad
  range falls back to the last 28 days); the API checks it again.
- `Cache-Control: no-store`, `nosniff`, and a file name reduced to `[A-Za-z0-9._-]`.

## Alternatives considered

### A separate `apps/portal`

- **Pros:** a hard deployment boundary; the client app could ship and scale on its own; its
  bundle carries none of the console's code.
- **Cons:** a second BFF to secure: another confidential OIDC client and secret, another
  session store namespace, CSP, cookie and login-state handling, and another container, CI job
  and Playwright harness. The client's pages reuse the console's API client, report tables and
  forms, which would have to move to a shared package first.
- **Why not chosen:** the security boundary that matters is the API (deny by default, tenant
  scope, FORCE RLS), and it is identical either way: a client's token carries the client's
  roles whichever app holds it. A second app would double the attack surface of the part we
  must get right (sessions and tokens) for no gain in what a client can reach. Revisit if the
  portal needs its own domain, release cadence or scale (see triggers).

### Keep clients in the console, hiding staff-only sections

- **Pros:** no new pages.
- **Cons:** the console speaks the agency's language (readiness, SEO internals, raw approval
  payloads) and is built for desktop operators; clients would see a tool, not a report.
- **Why not chosen:** §8.2 asks for a dashboard clients open themselves; a simpler, mobile-first
  area is the product.

### Grant clients more (e.g. `analytics.manage` to approvers, booking writes to approvers)

- **Why not chosen:** nothing in the portal needs it; the existing grants follow §3/§4.4 (clients
  approve content and proposals, see results and bookings; the client's admin runs its booking
  desk).

## Consequences

### Positive

- One login, one session model, one CSP: the portal inherits ADR 0027's ASVS L3 session
  handling and every console hardening for free.
- The UI and the API cannot disagree about permissions: the UI reads them from the API.
- Staff can check what the client sees before a meeting.

### Negative

- The console bundle grows by the portal's pages; a defect in shared console code can reach
  both audiences.
- Preview shows staff permissions, not a specific client role's; a true "view as" needs
  separate work.
- `client_admin`'s management grants (Brand Brain writes, booking catalogue, connections) have
  no portal page yet; the agency does that work in v1 and the console sends clients to the
  portal.
- Lists show the first page (100 items, bookings 200 per window), as in the console.

## How it is enforced

- API: `permissions.test.ts` writes out the full matrix and pins the portal's grants;
  `app.test.ts` and the Postgres end-to-end test cover `permissions` on `GET /v1/me`; the route
  authorization suites cover every endpoint the portal calls.
- Console: unit tests for access rules, loaders (no call without the permission), handlers
  (module routes only, never the generic decision; comment required), CSV (injection, BOM,
  quoting, file name) and the portal components; coverage gate ≥ 90%.
- Playwright: a client approver signs in, lands in the portal, reads every section, downloads
  both CSVs, and is sent back from the console; staff see the preview banner. The test user
  `e2e-client` is in the development realm and `e2e/prepare.ts`.
- That the portal's pages only hide (and the API decides) is enforced by review and by the API's
  authorization suites; no UI test can prove it.

## Revisit triggers

- The portal needs its own domain (e.g. a client-branded host), its own release cadence, or a
  separate WAF or rate-limit policy.
- Client sessions need a different lifetime or MFA policy from staff sessions (a second
  Keycloak client would then be justified).
- Portal v2 (chat ordering, §7) or client self-service writes (catalogue, Brand Brain) arrive.
- Measured LCP of portal pages exceeds 2.5 s at p75 (ENGINEERING_STANDARDS §7).
