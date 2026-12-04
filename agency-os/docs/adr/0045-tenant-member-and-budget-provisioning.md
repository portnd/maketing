# 0045. Tenant, member and budget provisioning: platform operators, a dedicated provisioner role and one-time invite links

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Founder (decided 2026-12-04: build provisioning now so client #2 onwards gets its
  own workspace; invites by one-time link because stage 0 Keycloak has no SMTP), Claude
- **Related:** ENGINEERING_STANDARDS §2, §4.3, §4.4, §4.5, §5, §6; ADR
  [0004](0004-aurora-postgresql-with-pgvector-and-rls.md) (dedicated role, never BYPASSRLS),
  [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md) (self-hosted
  Keycloak), [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md) (console BFF),
  [0029](0029-mcp-connector-read-only-over-the-api.md) and
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md) (MCP),
  [0039](0039-client-portal.md) (client roles).

## Context

Every tenant, user, membership and budget so far was created by hand-run SQL as the schema owner
(`infra/internal/provision-founder.sql`, `apps/demo/scripts/run-demo.ts`). `agency_app` can only
read `core.tenants`, `core.users`, `core.memberships` and `core.tenant_budgets` (migrations 0002,
0005), and the API maps a token's `sub` to `core.users.idp_subject` without creating anyone. Client
#2 (JE Solar) therefore had to go into the internal test workspace.

Forces:

- **Isolation.** Provisioning writes rows for tenants the caller may not belong to (a new tenant
  has no members yet). ADR 0004 forbids BYPASSRLS on the application role and asks for a dedicated,
  audited role for cross-tenant work, as `agency_outbox_relay` does (0005).
- **No email on stage 0.** Keycloak has no SMTP, so Keycloak's "execute actions" email cannot
  deliver an invitation. **TO VERIFY (owner: Claude, before stage 1):** whether Keycloak 26 offers
  an email-less, single-use action link through its admin API; none was found in its documented
  admin REST API (checked 2026-12-04), so this ADR builds its own link.
- **Who may do it.** Creating tenants and setting AI budgets is agency administration, above any
  tenant role. A client must be able to run its own team without being able to grant itself agency
  access.
- **Audit.** Every change to who can see a client's data must be recorded in that client's own
  tamper-evident chain (ENGINEERING_STANDARDS §5).
- **No network inside transactions** (§4.4): the identity provider is called outside them.

## Decision

1. **Platform operators.** `core.platform_operators(user_id PK, granted_at, granted_by)`, FORCE RLS;
   `agency_app` may read only the caller's own row (`user_id`), nobody may list operators, and no
   application path writes the table: operators are granted by SQL (`provision-founder.sql`). The
   API has a new access kind, `access.platform()`, checked by an authorization hook against that
   row; platform routes ignore tenant roles entirely. `GET /v1/me` reports `platformOperator` so
   the console only offers what the API would accept.
2. **A dedicated database role, `agency_provisioner`** (NOLOGIN, NOBYPASSRLS, owns nothing), used
   by a separate API pool (`DATABASE_PROVISIONER_URL`, login `agency_provisioner_login`):
   - column-level grants only: INSERT tenants (id, slug, name), UPDATE tenants (status); INSERT
     users (id, idp_subject, email, display_name), never UPDATE or DELETE; memberships INSERT,
     UPDATE (role), DELETE; budgets INSERT and UPDATE (cap, warning ratio; the currency is fixed);
     invitations INSERT and UPDATE (accepted, revoked) but **no SELECT on `token_sha256`**; the
     audit chain heads and INSERT on audit events;
   - its own policies: every write is tied to the tenant the transaction declares
     (`app.tenant_id`); its only cross-tenant reads are the tenant list and budgets (operators),
     users (global identities, matched by email) and **the one invitation whose token hash the
     transaction presents** (`app.invitation_token_sha256`, read by
     `core.current_invitation_token_sha256()`, malformed values fail closed);
   - it reaches no other table in any schema (pinned by the isolation suite's exact grant list).
3. **One-time invite links.** `core.invitations(id, tenant_id, email, role, token_sha256,
expires_at, accepted_at, accepted_by, revoked_at, created_by, timestamps)`. The token is 32
   random bytes (base64url, 43 characters), returned once in the API response that creates the
   invitation; only its SHA-256 is stored. Links expire after 72 hours (the database allows at most
   7 days), are single use (accepting locks the row), can be revoked, and a new invitation to the
   same address in the same tenant revokes the open one (unique partial index). The console puts the
   token in the URL **fragment** (`/invite#<token>`) rather than the path the original plan named:
   browsers never send a fragment, so the secret stays out of access logs, proxies and Referer
   headers; the page removes it from the address bar as soon as it is read, and the public
   accept/preview routes take it in the request body only.
4. **Accepting a link.** The API validates the token (unknown and malformed tokens get the same
   404; used, revoked or expired links get a reason the invitee can act on), then:
   - an address that already has an Agency OS identity only gains the membership (no IdP call);
   - otherwise it calls a `IdentityProviderAdmin` port, **outside any transaction**: the Keycloak
     adapter uses the confidential service-account client `agency-os-provisioner` (client
     credentials only, realm-management `manage-users` and nothing else, scoped to the client, plus
     the `kc-admin-api` scope that carries the audience Keycloak's admin API requires). It is
     idempotent by email: it finds or creates the account (username = email) with a random one-time
     password and the required actions `UPDATE_PASSWORD` and `CONFIGURE_TOTP`. If an account made at
     or after the invitation still waits for its first sign-in, a retry gives it a fresh one-time
     password; any other existing account is only linked;
   - then one transaction, in the invitation's tenant scope, re-checks and locks the invitation,
     inserts `core.users` if needed and the membership, marks the invitation accepted and appends
     the audit event. A refusal rolls back everything the use case wrote.
     The one-time password is returned once, to the invitee, in that response: never stored, never
     logged, never in the audit chain.
5. **Who manages members.** New permissions: `member.read` (agency_owner, strategist,
   client_admin), `member.manage` (agency_owner, client_admin) and `budget.read` (agency_owner,
   strategist, engineer, performance). A domain rule in `modules/tenancy` (`mayManageRole`) limits
   a client admin to client roles for inviting, changing and removing; platform operators and the
   agency owner manage every role; nobody changes or removes their own membership.
6. **Suspension closes a tenant.** A member's role is resolved only in an active tenant, so a
   suspended tenant answers 404 to its members while operators still manage it. Offboarding stays
   with the paused PDPA work and is never set or undone here.
7. **Audit in each tenant's own chain**: `tenant.created`, `budget.set`, `member.added`,
   `member.invited`, `invite.revoked`, `invite.accepted`, `member.role_changed`, `member.removed`,
   `tenant.suspended`, `tenant.reactivated`, with pseudonymous ids and roles only (no email).
8. **No MCP provisioning tools.** Privileged account changes stay out of the LLM path;
   `list_workspaces` is unchanged.
9. **Routes:** `GET|POST /v1/platform/tenants`, `PATCH /v1/platform/tenants/:id`,
   `PUT /v1/platform/tenants/:id/budget`, `POST /v1/platform/tenants/:id/invitations`;
   `GET /v1/tenants/:t/members`, `POST /v1/tenants/:t/invitations`,
   `DELETE /v1/tenants/:t/invitations/:id`, `PATCH|DELETE /v1/tenants/:t/members/:id`,
   `GET /v1/tenants/:t/budget`; public `POST /v1/invitations/preview` and
   `POST /v1/invitations/accept` (10 attempts per client per minute). Without the provisioner pool
   and Keycloak client configured, every provisioning call fails closed with `CONFIG_INVALID`.

## Alternatives considered

### BYPASSRLS or the schema owner for the API

- **Pros:** no new role, no new policies.
- **Cons:** one bug in the API would expose every tenant; it contradicts ADR 0004.
- **Why not chosen:** a dedicated role with column grants and tenant-tied policies costs one
  migration and keeps the blast radius to tenancy tables.

### Keycloak's "execute actions" email, or self-registration

- **Pros:** Keycloak sends the link; no token table.
- **Cons:** needs SMTP (stage 0 has none); self-registration would let anyone create an account.
- **Why not chosen:** unavailable on stage 0 and weaker. Revisit with SMTP (see triggers).

### Just-in-time user creation on first sign-in

- **Pros:** no invitation step.
- **Cons:** someone must still create the Keycloak account and decide the tenant and role; JIT
  alone grants nothing safely.
- **Why not chosen:** it does not answer who decides membership.

### MCP tools for provisioning

- **Pros:** create a workspace from chat.
- **Cons:** puts privileged, irreversible account changes in the LLM path (§5.1).
- **Why not chosen:** not needed; the console covers it.

## Consequences

### Positive

- Client #2 onwards gets its own workspace, budget and team without SQL, audited per tenant.
- A client admin can run the client's own team; the agency keeps control of agency roles.
- The database, not only the API, limits what the provisioning path can do.

### Negative

- A second pool and a second Keycloak client to operate, and a client secret to rotate.
- The invitation link is a bearer secret for 72 hours: whoever holds it can join. Mitigations:
  shown once, single use, revocable, short-lived, sent privately; the joined account still needs
  its own new password and an authenticator app at first sign-in.
- `emailVerified` stays false on stage 0: possession of the link is not proof of the address.
- **TO VERIFY (owner: founder, first stage 0 deploy):** with `KC_HOSTNAME_ADMIN` set to the
  loopback admin URL, Keycloak's admin API accepts the service account's token on the internal URL
  (`infra/internal/README.md` has the check). If not, accepting an invite fails closed with
  `DEPENDENCY_UNAVAILABLE` and nothing is half-created.
- Keycloak 26's user profile may ask an invitee for a last name at first sign-in when the display
  name is one word (the adapter splits "first rest" into given and family names).

## How it is enforced

- `platform/db/test/tenant-isolation.test.ts`: inventory of every table, FORCE RLS, the exact grant
  list of `agency_provisioner` and of `agency_app` on the new tables, the cross-tenant policy list,
  and behaviour tests for the provisioner (scoped writes, token-only lookup, denied statements).
- `modules/tenancy`: domain and property tests (expiry, single use, revocation, role limits,
  budgets), mutation testing on the domain, integration tests on PostgreSQL as
  `agency_provisioner_login` (rollback, races, audit chain verification), and a contract test of the
  Keycloak adapter against the development Keycloak image and realm (service account limited to
  user management).
- `apps/api/test/provisioning-routes.test.ts`: every role × every tenant route, operator-only
  platform routes, public routes rate-limited and never logging tokens or passwords;
  `provisioning-e2e.test.ts`: create tenant → invite → accept → `/v1/me` on real PostgreSQL.
- `apps/console/e2e/provisioning.spec.ts`: the operator journey in a real browser, including that
  no request carries the token.
- The authorization hook refuses to start the API if a route declares no access policy.

## Revisit triggers

- SMTP (or another delivery channel) is available: consider emailing the link and setting
  `emailVerified` on acceptance.
- Keycloak offers an email-less single-use action link through its admin API.
- More than a handful of operators, or operators outside the founder: add an audited operator
  grant path and per-operator scopes.
- SCIM for enterprise clients (ENGINEERING_STANDARDS §5): provisioning moves behind the IdP.
