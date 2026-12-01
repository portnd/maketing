# 0004. Aurora PostgreSQL 17 with pgvector, schema per bounded context, FORCE RLS

- **Status:** Accepted; hosting superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A4, §4.3; ENGINEERING_STANDARDS §4; ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0005](0005-sql-first-migrations-and-kysely.md), [0008](0008-aws-region-thailand-with-singapore-fallback.md), [0014](0014-secrets-manager-and-kms-envelope-encryption.md)

## Context

Agency OS stores data for many client tenants: contacts and personal data (PDPA),
home addresses for B2C sessions, OAuth tokens, bookings, money, audit events, and
embeddings for Brand Brain retrieval. Cross-tenant leakage is the top risk (R3/R4).
We need relational integrity, transactions, a vector index, and isolation that does
not depend on every query remembering a `WHERE tenant_id = …`.
DR target: RPO ≤ 5 min, RTO ≤ 1 h, Multi-AZ (ENGINEERING_STANDARDS §9).

## Decision

1. **Engine:** Amazon **Aurora PostgreSQL-compatible, major version 17**, Multi-AZ in
   production, PITR enabled. **pgvector** for embeddings (HNSW indexes) — no
   separate vector database.
2. **Local and test:** container image **`pgvector/pgvector:pg17`** for local dev
   (`docker compose`) and Testcontainers integration tests, so tests run against
   real Postgres 17 + pgvector.
3. **Schemas per bounded context:** each module owns one Postgres schema
   (e.g. `booking`, `conversation`, `brand_brain`). Cross-cutting tables
   (tenants, users, memberships, audit events, approval requests, cost entries,
   outbox events, consent records) live in schema **`core`**. Foreign keys may point
   from a context schema into `core`, never between two context schemas.
4. **Row-Level Security:** every tenant table has `tenant_id uuid NOT NULL`,
   `ENABLE` **and** `FORCE ROW LEVEL SECURITY`, with policies keyed on
   `current_setting('app.tenant_id')`. The tenant is set only via
   `set_config('app.tenant_id', $1, true)` (transaction-local) inside the
   transaction that runs the use case. An unset or empty setting must make the
   query fail or return no rows — never another tenant's rows.
5. **Roles:** the application connects as a login role **without `BYPASSRLS`** that
   **does not own any table**. Migrations run as a separate owner role. Per-role
   `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`.
6. **Pooling:** connection pooler (RDS Proxy or PgBouncer — chosen with the
   compute ADR implementation; pinning behaviour with `set_config` is **TO VERIFY**
   in W1).
7. **Conventions** from ENGINEERING_STANDARDS §4.2 apply: UUIDv7 PKs generated in
   the application, `timestamptz`, `NOT NULL` default, `CHECK` instead of PG `ENUM`,
   unique constraints include `tenant_id`, monthly partitioning for large
   time-series (e.g. daily performance).

## Alternatives considered

### Amazon RDS for PostgreSQL (non-Aurora)

- **Pros:** closer to community Postgres; usually lower base cost; simpler pricing;
  extension versions sometimes track upstream faster.
- **Cons:** slower failover and replica model compared with Aurora's shared
  storage (per AWS documentation; not measured by us); storage scaling is manual.
- **Why not chosen:** Aurora's managed HA/PITR fits the DR targets with less
  operational work and the budget allows it (D3). Kept as fallback if Aurora
  PostgreSQL 17 + pgvector is unavailable in the chosen region.

### Separate vector database (OpenSearch, Pinecone, etc.)

- **Pros:** purpose-built ANN at very large scale; richer hybrid search features.
- **Cons:** second datastore to secure, back up and keep consistent; tenant
  isolation must be re-implemented outside RLS; SaaS options move data outside
  our AWS perimeter.
- **Why not chosen:** our vector volume per tenant (brand documents, assets) is
  modest; keeping embeddings next to the rows they describe, under the same RLS,
  is simpler and safer.

### Database-per-tenant or schema-per-tenant

- **Pros:** strongest isolation; per-tenant backup/restore and deletion is trivial.
- **Cons:** migrations × N tenants; connection and pool explosion; cross-tenant
  agency reporting becomes hard; operational cost grows with each client.
- **Why not chosen:** shared tables + FORCE RLS + an automated isolation suite give
  strong isolation at far lower operating cost. Revisit for clients who contract
  for dedicated infrastructure.

### Application-level filtering only (no RLS)

- **Pros:** simplest; no `set_config` per transaction; no policy overhead.
- **Cons:** a single missing `WHERE` leaks data; nothing at the database catches it.
- **Why not chosen:** violates "security & data integrity first".

### DynamoDB or another NoSQL store

- **Pros:** serverless scaling; predictable single-key latency.
- **Cons:** no relational integrity, joins or ad-hoc reporting; no RLS; vector
  search needs another service.
- **Why not chosen:** our domain is relational and reporting-heavy.

## Consequences

### Positive

- Tenant isolation is enforced by the database even if application code is wrong.
- One datastore for relational data, JSON and vectors: one backup, one security model.
- Schemas per context make ownership visible and enable per-context grants later.

### Negative

- Every request must run inside a transaction that sets `app.tenant_id`; forgetting
  it fails closed, which surfaces as errors during development.
- RLS policies add planning/execution overhead; indexes must lead with `tenant_id`
  so policies stay index-friendly. Hot-path queries need `EXPLAIN (ANALYZE, BUFFERS)`.
- Cross-tenant jobs (agency-wide reporting, retention sweeps) need a deliberate,
  audited path (dedicated role or per-tenant iteration) — not BYPASSRLS on the app role.
- Aurora costs more than RDS; I/O pricing mode must be chosen from measured usage.
- pgvector version and index features on Aurora may lag upstream.
- **TO VERIFY (W0, with ADR 0008):** Aurora PostgreSQL 17 availability and the
  supported pgvector version in `ap-southeast-7`, and in `ap-southeast-1` as fallback.

## How it is enforced

- **Tenant isolation suite** (Testcontainers, `pgvector/pgvector:pg17`): discovers
  every table with a `tenant_id` column and asserts RLS is enabled and forced, a
  policy exists, cross-tenant reads/writes fail, and an unset `app.tenant_id` fails
  closed. A new table without a policy fails CI.
- Role tests assert the app role has no `BYPASSRLS` and owns no tables.
- `squawk` lints migrations; CODEOWNERS requires 2 approvals for migrations and RLS.
- dependency-cruiser + review: only `platform/db` sets the tenant context.

## Revisit triggers

- Vector workload outgrows pgvector on Aurora (measured recall/latency below the
  Brand Brain eval thresholds, or index build times blocking deploys).
- Aurora PostgreSQL 17 or pgvector is not available in the chosen region (W0 check).
- A client contract requires dedicated database infrastructure.
- RLS overhead is shown by `EXPLAIN` to break the 50 ms hot-path query budget
  and cannot be fixed with indexes.
