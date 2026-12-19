# 0013. Managed OIDC identity provider (WorkOS by default, compared with Auth0)

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path; decision 2 (MFA) amended for stage 0 by [0061](0061-a-password-alone-signs-in.md)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A13, §5 C2, §6 W1–W2; ENGINEERING_STANDARDS §5 (ASVS L3 for authn/authz); ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0003](0003-fastify-zod-rest-openapi-3-1.md)

## Context

Two user populations log in: agency staff (Console) and client users (Portal:
viewers, approvers, admins). Enterprise clients (B2B playbook) expect SSO
(SAML/OIDC), automated user provisioning/deprovisioning (SCIM) and MFA. Building
authentication ourselves (password storage, MFA, recovery, SAML parsing, session
security) is high-risk and offers no differentiation. Authentication targets OWASP
ASVS Level 3.

## Decision

1. **Authentication is delegated** to a managed OIDC IdP. **Default: WorkOS**
   (enterprise SSO via SAML/OIDC, SCIM directory sync, hosted login with MFA).
   **Auth0** is the evaluated alternative and the fallback if WorkOS fails the W0/W1
   checks below.
2. **MFA is mandatory** for all staff; enforced for client admins/approvers and
   available to all client users. Sessions are short-lived; refresh handled server-side.
3. **Authorization stays in Agency OS** (`modules/identity-access`, `modules/tenancy`):
   roles, tenant membership and deny-by-default checks are ours. The IdP asserts
   identity only. We store our own user ID mapped to the IdP subject, so the IdP is
   replaceable.
4. Integration is behind an `IdentityProvider` port; only the adapter knows the
   vendor SDK/protocol details.
5. SCIM events (user deactivated) revoke sessions and memberships promptly and are
   audit-logged.

## Alternatives considered

### Auth0 (Okta)

- **Pros:** very mature; broad feature set (rules/actions, adaptive MFA, many social
  and enterprise connections); offers region-specific tenant hosting (which regions
  are available to us: TO VERIFY); large community.
- **Cons:** pricing for enterprise connections and B2B features can escalate with
  client count (exact pricing to be quoted); configuration surface is large.
- **Why not default:** WorkOS's pricing/feature model is built around "add SSO/SCIM
  per enterprise client", which matches our B2B onboarding. Decision can flip on the
  checks below.

### Amazon Cognito

- **Pros:** inside the AWS perimeter and region (data residency); low cost; IAM integration.
- **Cons:** weaker developer experience and customisation; enterprise SSO
  administration per client is more manual; SCIM provisioning support is limited or
  absent (TO VERIFY); fewer B2B features.
- **Why not chosen:** enterprise SSO/SCIM onboarding is a sales requirement; we would
  build that admin layer ourselves.

### Self-hosted Keycloak (or similar)

- **Pros:** open source; full control; data stays in our AWS account; SAML/OIDC/MFA supported.
- **Cons:** we operate, patch and secure a critical internet-facing system; upgrades
  and HA are ours; security incidents in auth are ours.
- **Why not chosen:** operating identity infrastructure is exactly the risk we want to avoid.

### Build in-house authentication

- **Pros:** total control; no vendor fee.
- **Cons:** highest security risk; large effort for MFA, recovery, SAML, SCIM.
- **Why not chosen:** violates the security priority and the "do not build auth" rationale.

## Consequences

### Positive

- Enterprise SSO/SCIM/MFA available from the first enterprise client without building it.
- Reduced attack surface: no password storage on our side.
- Vendor replaceable thanks to our own user IDs and a port/adapter boundary.

### Negative

- Identity data (emails, names, login events) processed by a third party, likely
  outside Thailand — requires DPA and PDPA cross-border assessment.
- Availability dependency: IdP outage blocks logins (existing sessions continue
  until expiry).
- Per-connection or per-user pricing grows with clients.
- **TO VERIFY (W0/W1):** WorkOS data-hosting region(s) and DPA terms; Auth0 regional
  tenant options; both vendors' MFA enforcement controls (per org/role); SCIM
  support details; current pricing for our expected client count.

## How it is enforced

- dependency-cruiser: vendor SDK imports allowed only in the identity-access
  infrastructure adapter.
- Authorization test suite covers every endpoint (allowed and denied) independent of the IdP.
- Integration tests use a local OIDC test issuer (no real IdP in CI).
- Semgrep rules: no password hashing or credential storage code in the repo; tokens
  validated (issuer, audience, expiry, signature) only through the auth plugin.
- Pen test (W12) covers authentication flows.

## Revisit triggers

- W0/W1 checks fail for WorkOS (data hosting, DPA, MFA enforcement, pricing) → switch to Auth0.
- A client requires identity data to stay in Thailand → evaluate Cognito or
  self-hosted in-region options.
- IdP cost per client becomes material relative to package price.
- Vendor security incident or SLA breach.
