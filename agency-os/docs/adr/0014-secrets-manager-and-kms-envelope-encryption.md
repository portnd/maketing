# 0014. AWS Secrets Manager for secrets; KMS envelope encryption for sensitive data

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A14, §11 R3/R4; ENGINEERING_STANDARDS §4.5, §5; ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0012](0012-s3-and-cloudfront-with-kms-for-storage.md)

## Context

Two different problems:

1. **System secrets** — database credentials, API keys for Anthropic/IdP/Temporal,
   webhook signing secrets, platform app secrets. Few, high-value, must rotate.
2. **Tenant secrets and sensitive fields** — OAuth refresh/access tokens for each
   client's LINE/Meta/Google/TikTok accounts, and sensitive personal data such as
   home addresses. Many (grows with clients × platforms), stored in Postgres, must be
   unreadable from a DB dump, backup or SQL-injection read.

## Decision

1. **System secrets** live in **AWS Secrets Manager**, one secret per purpose per
   environment, rotation enabled where the target supports it (RDS credentials at
   minimum). Applications read them at startup through `platform/config` (validated
   by Zod, fail fast) and on rotation; never from code, images or committed files.
2. **Tenant secrets and sensitive fields** are encrypted at the application level
   with **envelope encryption** using **AWS KMS** customer-managed keys:
   a data key from KMS encrypts the value with an AEAD cipher (AES-256-GCM);
   the encrypted data key, ciphertext, nonce and key version are stored together;
   the KMS **encryption context includes `tenant_id`** (and the field/purpose), so a
   ciphertext cannot be decrypted under another tenant's context.
3. Encryption/decryption is implemented once in `platform/security`. Whether it
   wraps the AWS Encryption SDK for JavaScript or a thin wrapper over KMS
   `GenerateDataKey`/`Decrypt` + Node.js `crypto` is an implementation choice
   recorded in that package's README; either must pass the same test suite.
4. Separate KMS keys per environment and per data class (e.g. OAuth tokens, PII
   fields, Temporal payloads, S3); key policies grant decrypt only to the roles
   that need it. Automatic key rotation enabled.
5. Decrypted values are never logged, never placed in prompts (ENGINEERING_STANDARDS
   §5.1) and held in memory only as long as needed.

## Alternatives considered

### HashiCorp Vault (self-hosted or HCP)

- **Pros:** dynamic secrets, transit encryption engine, rich policy model, cloud-neutral.
- **Cons:** another critical system to operate or another vendor outside AWS;
  unsealing, HA and upgrades; licence changed to BSL in 2023.
- **Why not chosen:** Secrets Manager + KMS cover our needs inside the AWS perimeter
  with no extra operations.

### SSM Parameter Store (SecureString)

- **Pros:** cheaper; simple; KMS-backed.
- **Cons:** no built-in rotation workflows; fewer secret-management features.
- **Why not chosen for secrets:** rotation is required. May still be used for
  non-secret configuration.

### Database-level encryption only (Aurora storage encryption, pgcrypto)

- **Pros:** transparent (storage encryption); pgcrypto keeps logic in SQL.
- **Cons:** storage encryption does not protect against reads through the DB
  (SQL injection, over-privileged role, dumps); pgcrypto puts keys in SQL sessions
  and logs risk.
- **Why not chosen:** we need protection that survives a compromised DB read path.
  Storage encryption stays on as an additional layer.

### Third-party token vault services

- **Pros:** purpose-built for OAuth token storage and refresh.
- **Cons:** client tokens leave our perimeter; another vendor with broad access.
- **Why not chosen:** perimeter and trust concentration.

## Consequences

### Positive

- A DB dump, backup leak or injection read yields only ciphertext for tokens and
  sensitive fields.
- Tenant-bound encryption context adds a second isolation layer beside RLS.
- Every decrypt is a KMS call visible in CloudTrail — an audit trail of access.

### Negative

- KMS calls add latency and cost; data-key caching must be bounded (time/uses) and
  carefully reviewed.
- Encrypted columns cannot be searched or indexed; lookups need separate keyed
  hashes (blind indexes) where search is required.
- Key loss or a mis-scoped key policy makes data unrecoverable or inaccessible;
  key deletion must be guarded.
- Rotation of third-party secrets (platform app secrets) is partly manual.

## How it is enforced

- **gitleaks** on every commit/PR; Semgrep rules against hard-coded secrets and
  `process.env` outside `platform/config`.
- Property-based and unit tests in `platform/security`: round-trip, tamper detection
  (AEAD failure), wrong encryption context (other tenant) fails.
- Data catalog (`docs/data-catalog.md`) marks encrypted columns; review checks new
  sensitive columns use the encrypted type.
- Checkov: KMS rotation enabled, Secrets Manager encryption with CMKs, no plaintext
  secrets in ECS task definitions (secrets injected by ARN).
- SCP/key policies deny `ScheduleKeyDeletion` except to break-glass roles.

## Revisit triggers

- KMS latency or cost becomes material on a hot path (measured) → adjust data-key caching.
- A client requires BYOK / per-tenant customer-managed keys.
- Need for dynamic, short-lived database credentials at scale → reconsider Vault or
  IAM database authentication.
