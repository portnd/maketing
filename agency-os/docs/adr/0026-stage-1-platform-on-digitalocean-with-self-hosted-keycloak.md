# 0026. Stage 1 platform on DigitalOcean, with a self-hosted Keycloak identity provider

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder (sole decision-maker), Claude
- **Supersedes for stage 1:**
  - in full: [0008](0008-aws-region-thailand-with-singapore-fallback.md), [0009](0009-aws-organizations-control-tower-account-structure.md), [0010](0010-ecs-fargate-with-cloudfront-and-waf.md), [0012](0012-s3-and-cloudfront-with-kms-for-storage.md), [0013](0013-managed-oidc-idp-workos.md), [0014](0014-secrets-manager-and-kms-envelope-encryption.md)
  - in part, the hosting only: [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0007](0007-valkey-on-elasticache-for-cache-rate-limit-locks.md)
- **Unchanged:**
  - [0011](0011-terraform-infrastructure-as-code.md) (Terraform, now with the DigitalOcean provider)
  - [0006](0006-temporal-cloud-for-durable-workflows.md) (Temporal Cloud)
  - [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md) (Anthropic API; the Bedrock fallback stays a future option)
  - [0023](0023-voyage-ai-embeddings-for-brand-brain-retrieval.md) (Voyage)

## Context

The plan assumed AWS (Organizations, Control Tower, Aurora, ECS, KMS, Secrets Manager) and a
managed IdP (WorkOS). The founder is, for now, the only developer and operator. A DigitalOcean
account already exists. The founder wants login to be ours, with no per-user vendor fees and user
data kept with our own infrastructure.

What DigitalOcean offers (docs, read 2026-12-01):

- **Database:** managed PostgreSQL 17 with pgvector (`CREATE EXTENSION vector`). Point-in-time
  recovery is limited to the last 7 days. Clusters are encrypted at rest (LUKS).
- **Compute:** App Platform runs containers. Apps can join a VPC and reach the database on its
  private URL (`DATABASE_PRIVATE_URL`). App Platform stores values marked "Encrypt" in encrypted
  form and decrypts them at runtime.
- **Storage:** Spaces is S3-compatible object storage.
- **Region:** no Thailand region; the nearest is Singapore (SGP1). That is the same fallback region
  ADR 0008 accepted, so PDPA cross-border risk R11 is unchanged.
- **Not found:** a managed secrets manager, a KMS or a WAF. We treat them as absent and fill each
  gap ourselves.

## Decision

### 1. One platform: DigitalOcean, region SGP1, for everything that stores or processes client data

| Concern                | Stage 1 choice                                                                                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database               | DigitalOcean Managed PostgreSQL 17 + pgvector. Migrations, FORCE RLS, roles and the isolation suite are unchanged; only the host differs.                                                                 |
| Cache, rate limit      | DigitalOcean managed Valkey/Redis-compatible caching, private network only. Availability and version are verified in Sprint 7.                                                                            |
| Compute                | App Platform: API, worker and Keycloak as separate components in one VPC. Private database URLs only.                                                                                                     |
| Edge                   | Cloudflare in front of every public hostname: DNS, TLS, WAF and DDoS protection. App Platform accepts traffic only through Cloudflare, enforced with authenticated origin pulls or a shared header check. |
| Object storage         | Spaces, private buckets, signed URLs only. Media from the creative registry goes here.                                                                                                                    |
| Environments           | Separate DigitalOcean projects, VPCs and database clusters for `staging` and `prod`. `dev` stays local (Docker).                                                                                          |
| Infrastructure as code | Terraform `digitalocean` provider, in a new root next to the AWS roots, which are kept for the exit path. State lives in a private Spaces bucket with versioning.                                         |
| Durable workflows      | Temporal Cloud (ADR 0006), reached over TLS with an API key.                                                                                                                                              |

### 2. Identity: self-hosted Keycloak, behind the existing `IdentityProvider` port

- **Keycloak** is the default. It is Apache-2.0 licensed and mature. It provides OIDC, MFA
  (TOTP and passkeys/WebAuthn), password policies, brute-force protection, email verification,
  account recovery, SAML/OIDC federation for clients' corporate SSO, and OAuth 2.1 with dynamic
  client registration.
- **Zitadel** is the evaluated alternative: lighter, and natively multi-tenant. It is not the
  default because sources disagree on its licence (AGPL-3.0 from v3) and because its fit for our
  model is less proven.
- **Keycloak only answers "who is this user".** Roles, tenant membership and deny-by-default
  authorization stay in Agency OS (ADR 0013 decisions 3 and 4 carry over). The API already
  verifies OIDC tokens against a JWKS URL, so it needs only configuration.
- **Hardening:**
  - realm per environment; MFA required for every account;
  - passkeys enabled;
  - brute-force detection on, and a password policy with a deny-list of common passwords;
  - short-lived access tokens with refresh-token rotation;
  - admin console reachable only through Cloudflare Access (or the VPC), never on the public login
    hostname;
  - Keycloak's own database is a separate database on the managed cluster, with its own
    credentials.
- **Operations:** pin the Keycloak version, apply security releases within 7 days, export the
  realm configuration to Git, and back it up with the database (decision 4).
- **Sprint 7 spike (gate before building on it):**
  - the OAuth flow a Claude custom connector (MCP) needs works end to end;
  - memory and CPU fit an App Platform component;
  - passkey sign-in works.

  If Keycloak fails, the alternative is re-evaluated with an amendment here.

### 3. Secrets without a managed secrets manager

- **Static secrets** (database URLs, Anthropic, Voyage, Temporal and Cloudflare credentials, the
  key-encryption key) are App Platform encrypted variables.
  - Their source of truth is SOPS-encrypted files in Git, with an `age` key held offline by the
    founder.
  - CI decrypts them only for deploy.
  - They are never logged, and the config layer wraps them in `SecretString`.
- **Runtime secrets written by the system**, such as each client's ad-platform tokens (ACTION_PLAN
  §8.10), use envelope encryption in PostgreSQL:
  - a fresh data key per secret, AES-256-GCM, through `node:crypto`;
  - the data key is wrapped by a key-encryption key that has a key id, so keys can rotate without
    downtime;
  - rows are tenant-scoped under RLS, every read is audited, and decryption happens only in the
    worker.
- **Rotation:** platform keys every 90 days and on any suspicion of compromise. A runbook covers
  revocation. The DigitalOcean API token for CI is scoped to the minimum resources it needs.

### 4. Backups beyond 7 days

- **Point-in-time recovery:** managed PITR covers the last 7 days.
- **Daily logical backups:** `pg_dump`, encrypted with an `age` key, written to a separate
  private Spaces bucket in a different region, kept for 35 days.
- **Monthly archives:** kept for 1 year, then deleted (data catalog retention).
- **Restore drills:** monthly, into a scratch cluster, with the isolation suite run against the
  restore. ENGINEERING_STANDARDS keeps its DR drill.

### 5. Access and audit

- **DigitalOcean team:** MFA enforced for every member; the fewest owners possible; resources
  grouped per environment project.
- **Application audit:** actions inside Agency OS are already recorded in our hash-chained audit
  log.
- **What we lose:** DigitalOcean has no equivalent of an organisation-wide immutable CloudTrail.
  This is the main control given up for stage 1; it is accepted while one person operates the
  platform.

## Alternatives considered

### Stay with the AWS plan

- **Pros:** Thailand region, the richest security controls (KMS, Secrets Manager, WAF,
  CloudTrail, Control Tower), and the easiest path to SOC 2 or ISO 27001.
- **Cons:** for one operator, the most setup and the most to operate, and a new account.
- **Why not chosen:** too heavy for stage 1. It remains the exit path (below).

### Login on DigitalOcean, everything else on AWS

- **Why not chosen:** two clouds to secure, back up and monitor, for one person.

### Write our own login

- **Why not chosen:** a large security surface to build and patch forever (password storage, MFA,
  recovery, sessions, an OAuth 2.1 server for MCP). Keycloak gives the same ownership of user data
  without writing the cryptographic parts.

### Managed IdP (WorkOS, Auth0, Cognito)

- **Why not chosen:** the founder chose to keep login in-house. WorkOS's free tier was generous;
  cost was not the deciding factor.

## Consequences

### Positive

- One platform, simple enough for one operator; working infrastructure in days, not weeks.
- Login and user data stay on our infrastructure, with no per-user fees.
- The application does not change: Postgres, S3-compatible storage, containers, OIDC and
  Terraform all carry over.

### Negative

- We run Keycloak ourselves: patching, backups and monitoring.
- No Thailand region. If a client requires in-country data, we move.
- Weaker platform-level controls than AWS (no KMS or HSM, no org-wide immutable trail, PITR
  limited to 7 days). This is mitigated by decisions 3 to 5, not removed.
- Enterprise clients asking for compliance attestations will find this platform harder to
  certify.

## Exit path to AWS

- **The code stays portable:**
  - no DigitalOcean-specific APIs in application code;
  - storage goes through an S3-compatible client;
  - secrets go through our own interfaces.
- **Data and infrastructure move cleanly:** a move is a `pg_dump`/`pg_restore` (or logical
  replication) plus Spaces → S3 sync, and the AWS Terraform roots remain in the repository.
- **Keycloak moves with its database.** OIDC issuer URLs live behind our domain, so tokens and
  clients keep working after the move.

## How it is enforced

- **Repository checks:** Terraform `validate` and Checkov run on the DigitalOcean root in CI;
  Semgrep and gitleaks keep plaintext secrets out of the repository.
- **Tests:** the isolation suite runs in CI and against every restore drill; tests cover envelope
  encryption (key ids, rotation, tamper detection through the GCM tag).
- **Gates:** the Keycloak spike result is recorded before the MCP connector is built on it.

## Revisit triggers

- A client requires data stored in Thailand, or a compliance attestation we cannot provide here.
- A second operator joins (multi-person access needs stronger platform audit).
- Load or availability needs exceed what App Platform and the managed database provide.
- The Keycloak spike fails, or Keycloak's licence or security posture changes.

## Amendment — 2026-12-01: stage 0, internal testing on a shared server

Before building stage 1, the founder chose to test internally on an existing DigitalOcean
server that already runs other systems (`68.183.176.150`, Debian 11, 4 vCPU, 8 GB). The founder
also chose to defer Cloudflare and the account's 2FA for now. Stage 0 therefore differs from
decisions 1–5:

- **Hosting:** one Docker Compose project (`infra/internal/`) next to other systems.
  - **Memory limits:** set on every container.
  - **No published ports:** the shared Caddy reaches only `api` and `keycloak` over its own
    network, and the Keycloak admin console listens on 127.0.0.1 behind an SSH tunnel.
- **Data stores:** PostgreSQL, Valkey and a Temporal dev server (SQLite file) run as
  containers, not managed services.
- **Secrets:** random secrets generated on the server into a mode-600 `.env`, not SOPS.
- **Configuration:** the services run with `NODE_ENV=development`, because the production
  configuration requires controls stage 0 does not have, such as TLS to the database. Running
  them as "production" would misstate what is guaranteed.
- **No real client personal data** until the checklist in `infra/internal/README.md` is done:
  - account 2FA;
  - a Cloud Firewall allowing only 22, 80 and 443;
  - SSH keys only;
  - a supported OS;
  - off-server backups with a tested restore;
  - a hardened, exported Keycloak realm.
- **Risks found during the read-only survey:** other systems on this server expose PostgreSQL
  (5432) and Redis (6379) to the internet, along with other ports. The OS is past its security
  support. A compromise through them would reach this deployment too; this is why the data rule
  above exists.
- **Update (2026-12-01):** the founder approved a DigitalOcean Cloud Firewall on this server,
  `shared-server-web-and-ssh-only`.
  - **Inbound:** only TCP 22, 80 and 443 are allowed.
  - **Now closed to the internet:** ports 3000, 3002, 3389, 5432, 6379 and 8080, including other
    projects' PostgreSQL and Redis.
  - **Unaffected:** traffic inside the server (Docker networks, Caddy upstreams) and outbound
    traffic.
