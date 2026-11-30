# 0003. Fastify + Zod, versioned REST with OpenAPI 3.1

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A3; ENGINEERING_STANDARDS §2, §3, §5, §7; ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0007](0007-valkey-on-elasticache-for-cache-rate-limit-locks.md)

## Context

`apps/api` serves the Console and Portal, receives webhooks (LINE, Meta, Google,
booking/payment providers) and will later expose an API to enterprise clients.
Requirements: input validation at every entry point, a machine-readable contract,
p95 < 200 ms reads / < 400 ms writes, webhook ack < 1 s, and a domain that does not
depend on the HTTP framework.

## Decision

1. **HTTP framework:** Fastify, used only in `interface/` layers and the `apps/api`
   composition root. Domain and application code never import Fastify.
2. **Validation and schema source of truth:** Zod. Every request body, query,
   params, headers we rely on, and every response is described by a Zod schema;
   the same schemas generate the OpenAPI document and validate at runtime. The
   integration library between Fastify, Zod and OpenAPI is chosen in the W1
   scaffold and recorded in `apps/api/README.md` (any choice must preserve
   "Zod is the single source").
3. **API style:** resource-oriented REST, JSON, **OpenAPI 3.1** document generated at
   build time and committed under `docs/api/`.
4. **Versioning:** URL major version (`/v1`). Breaking changes require `/v2`;
   additive changes stay in the current version.
5. **Errors:** one error envelope derived from the `platform/kernel` error catalog
   (stable code, human message, correlation ID). No stack traces or internal
   details leave the server.
6. **Webhooks:** verify signature, reject replays (timestamp + nonce), persist and
   ack fast, process asynchronously via Temporal; idempotent handlers.
7. **Cross-cutting plugins:** auth (OIDC, ADR 0013), deny-by-default authorization,
   per-tenant/user/IP rate limiting (ADR 0007), request size limits, security
   headers/CSP, OpenTelemetry instrumentation (ADR 0018).

## Alternatives considered

### NestJS

- **Pros:** batteries included (DI, modules, guards, OpenAPI decorators); familiar
  to Angular/Spring developers; large ecosystem.
- **Cons:** decorators and DI container encourage framework coupling into
  application code; validation typically via class-validator, duplicating Zod;
  more runtime magic to debug.
- **Why not chosen:** conflicts with "domain does not depend on framework" and
  "Zod is the single source of validation".

### Express

- **Pros:** ubiquitous, simple, huge middleware ecosystem.
- **Cons:** no built-in schema-based validation/serialization; weaker typing;
  slower than Fastify by Fastify's own published benchmarks (not measured by us).
- **Why not chosen:** we would rebuild what Fastify provides.

### Hono

- **Pros:** small, fast, web-standard APIs, good Zod/OpenAPI integration, runs on
  many runtimes.
- **Cons:** smaller ecosystem of mature plugins (auth, rate limit, multipart,
  OTel) than Fastify on Node; multi-runtime portability is not a requirement for us.
- **Why not chosen:** Fastify's plugin ecosystem and Node maturity matter more.

### tRPC

- **Pros:** end-to-end types between Next.js and API with almost no boilerplate.
- **Cons:** not a public, language-neutral contract; poor fit for webhooks and
  future enterprise API consumers; couples frontend and backend deployment.
- **Why not chosen:** we need an OpenAPI contract for clients and partners.

### GraphQL

- **Pros:** flexible client queries; one endpoint; strong schema.
- **Cons:** authorization per field and tenant is harder to get provably right;
  query cost/N+1 control needs extra machinery; caching and rate limiting are
  more complex; webhooks are still REST.
- **Why not chosen:** security and performance predictability outweigh query flexibility.

## Consequences

### Positive

- One schema drives validation, types and documentation — no drift.
- Fastify's schema-driven serialization and low overhead help the latency budgets.
- REST + OpenAPI is consumable by any client and testable with standard tooling.

### Negative

- Zod-to-OpenAPI conversion has edge cases (refinements, transforms) that cannot be
  expressed in JSON Schema; schemas must stay representable.
- Frontends must use a generated client or shared schemas to keep type safety (more
  setup than tRPC).
- URL versioning means maintaining `/v1` until clients migrate.

## How it is enforced

- dependency-cruiser: `fastify` may be imported only from `apps/api` and
  `modules/*/interface/`.
- CI `build` generates the OpenAPI document; a diff against the committed
  `docs/api/` spec fails the PR if it was not updated. Breaking-change detection
  on the spec is to be added to CI in W1 (tool TBD; recorded when chosen).
- Authorization test suite per endpoint (allowed and denied cases) and webhook
  signature/replay tests are required by ENGINEERING_STANDARDS §6.
- k6 performance tests against the latency budgets before an engine is released.

## Revisit triggers

- An enterprise client requires a protocol we do not offer (e.g. GraphQL, gRPC).
- Fastify or the chosen Zod/OpenAPI integration stops supporting our Node.js or
  TypeScript line (ADR 0001).
- Measured p95 latency budget breaches attributable to the framework layer.
