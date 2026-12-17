# 0007. Valkey on Amazon ElastiCache for cache, rate limiting and short-lived locks

- **Status:** Accepted; hosting superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A7; ENGINEERING_STANDARDS §5, §7; ADR [0003](0003-fastify-zod-rest-openapi-3-1.md), [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0006](0006-temporal-cloud-for-durable-workflows.md)

## Context

We need per-tenant / per-user / per-IP rate limiting on the API, outbound rate
limiting toward platform APIs (LINE, Meta, Google quotas), caching for expensive
reads (reports, Brand Brain lookups) and occasional mutual exclusion across worker
instances. These need sub-millisecond-class shared state that Postgres is not the
best place for.

## Decision

1. **Valkey** (Redis-protocol compatible, open-source) via **Amazon ElastiCache**,
   Multi-AZ, encryption in transit and at rest, auth enabled, in private subnets.
2. Uses, in order of importance:
   - **rate limiting** (sliding window / token bucket) per tenant, user and IP, and
     per connector toward external API quotas;
   - **cache** with an explicit, documented invalidation strategy per key family;
     tenant ID is always part of the key;
   - **short-lived locks for efficiency only** (avoiding duplicate work). Locks that
     protect correctness use Postgres (constraints, row locks, advisory locks) or
     Temporal workflow-ID uniqueness, not Valkey.
3. Valkey is **not a system of record**: losing it must not lose data. No personal
   data is cached unless the cache entry is encrypted and has a TTL.
4. Local/test: Valkey container (docker compose, Testcontainers).
5. Client library chosen in implementation; it must support TLS, cluster mode and
   OpenTelemetry instrumentation.

## Alternatives considered

### Redis (Redis Ltd. distribution / Redis Cloud)

- **Pros:** reference implementation; richest module ecosystem; vendor support.
- **Cons:** licence changed in 2024 away from BSD, adding licence review overhead
  and vendor dependence; Redis Cloud runs outside our AWS perimeter.
- **Why not chosen:** Valkey is protocol-compatible, open-source and AWS-managed,
  so we keep the ecosystem without the licence/vendor exposure.

### Postgres only (unlogged tables, advisory locks, materialized views)

- **Pros:** no extra datastore; transactional with business data.
- **Cons:** rate-limit counters on every request add write load to the primary;
  higher latency than an in-memory store.
- **Why not chosen:** would spend our most critical resource (primary DB) on
  ephemeral counters. Postgres remains the place for correctness locks.

### DynamoDB (TTL items, conditional writes)

- **Pros:** serverless; durable; conditional writes are a sound lock primitive.
- **Cons:** higher per-operation latency than in-memory; another data model; cost
  per request for high-frequency counters.
- **Why not chosen:** Valkey fits rate limiting and caching better.

### In-process memory only

- **Pros:** fastest, zero infrastructure.
- **Cons:** limits and caches are per-container; wrong under horizontal scaling.
- **Why not chosen:** API and workers run as multiple Fargate tasks.

## Consequences

### Positive

- Consistent limits across all API/worker instances; protects tenants from each
  other and us from platform quota bans.
- Cheap, fast cache for read-heavy reporting paths.

### Negative

- One more stateful service to secure, monitor and pay for.
- Cache invalidation bugs can serve stale data; every cache needs a documented strategy.
- Redis-style distributed locks are unsafe for correctness under failover/clock
  issues; engineers must know the "efficiency only" rule.
- If Valkey is down, rate limiting must fail in a defined way (decision per limiter:
  fail closed for abuse protection on auth endpoints, fail open with local fallback
  elsewhere) — needs tests.
- **TO VERIFY (W0, with ADR 0008):** ElastiCache for Valkey availability (node-based
  and serverless) in `ap-southeast-7`.

## How it is enforced

- Rate limiting is implemented once in `platform/security` and registered as a
  Fastify plugin in `apps/api`; dependency-cruiser restricts the Valkey client to
  `platform/*` infrastructure packages.
- Integration tests run against a real Valkey container (no mocks), including
  outage behaviour.
- Review checklist: every new cache documents key format (with tenant ID), TTL and
  invalidation; Semgrep rule to flag lock helpers used in domain/application code.
- Checkov on Terraform: encryption in transit/at rest and no public access.

## Revisit triggers

- ElastiCache for Valkey is unavailable in the chosen region.
- Measured Valkey cost or ops load is disproportionate to usage (e.g. usage fits in
  Postgres without breaching hot-path budgets).
- A need for durable streams/queues arises — use Temporal or a purpose-built
  service, not Valkey.

## Amendment — 2026-12-01 (Sprint 2): rate limiting fails open

The API's rate limiter uses Valkey as a shared store (`@fastify/rate-limit` with
`iovalkey`, namespace `agency-os:rate-limit:`) so limits hold across all instances.
When Valkey is unreachable the limiter **fails open** (`skipOnError: true`): the
client is configured with `enableOfflineQueue: false` and `maxRetriesPerRequest: 1`,
so requests are never stalled waiting for Valkey, and limits resume automatically
once it is reachable again.

- **Why:** rate limiting protects capacity; making Valkey a hard dependency of every
  request would turn a cache outage into a full API outage. WAF rate rules (ADR 0010)
  remain in front as the coarse, always-on layer.
- **Enforced by:** `VALKEY_URL` must be `rediss://` (TLS) in production (config
  validation); integration tests prove the shared budget across two instances and
  the fail-open behaviour against an unreachable Valkey.
- **Revisit when:** a feature needs a hard (fail-closed) limit, e.g. per-tenant AI
  spend — that uses the cost ledger's budget guard in PostgreSQL, not Valkey.

## Amendment — 2026-12-17: counted per person, files apart

The API counts a signed-in caller by user id, and anyone else by address. It used to count every
caller by address, but the console and the client portal call the API from one address for
everybody, so all staff and clients shared one budget of 300 requests a minute.

- **Why now:** the content pages show finished files (ADR 0055). One page asks for dozens of
  pictures, and a try-out with real sets used up the shared budget within a minute.
- Reading a file's bytes has its own budget (1,500 a minute per person), so pictures never stop a
  person from working.
- The limiter runs after authentication. The id is verified, so a caller cannot pick a new budget
  by claiming another one.
- **Enforced by:** route tests for two people at one address, and for files against other routes.
