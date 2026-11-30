# 0002. Modular monolith with hexagonal modules per bounded context

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A2, §4.1–4.2; ENGINEERING_STANDARDS §2; ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0020](0020-quality-and-security-tooling.md)

## Context

Agency OS will host 12+ engines (Reporting, Conversation, Booking, Content, Local
Search, B2B Pipeline, Media, Insight, Experiment, CRM, Commerce, Creator) on top of
shared platform capabilities (tenancy, identity, audit, approvals, cost ledger,
connectors, agent runtime). The team is small, the domain is still being
discovered with client #1, and the security priority (tenant isolation, audit) is
easier to guarantee in one deployable with one database than across many.

We still need boundaries strong enough that an engine can be extracted into its own
service later without a rewrite, and that business rules can be unit-tested without
I/O.

## Decision

1. **One repository, few deployables:** `apps/api` (Fastify) and `apps/worker`
   (Temporal) are the backend composition roots; `apps/console` and `apps/portal`
   are the frontends. All business code lives in libraries imported by these roots.
2. **Bounded contexts as modules:** each context is a package under `modules/<name>/`
   with four layers:
   - `domain/` — entities, value objects, domain rules; pure, no I/O, no framework imports;
   - `application/` — use cases, ports, authorization checks, transaction boundaries;
   - `infrastructure/` — adapters (DB via Kysely, external APIs, LLM, queues);
   - `interface/` — HTTP routes, Temporal workflows/activities, CLI.
3. **Dependency rule:** `domain` imports nothing from `application`/`infrastructure`/
   `interface`; `application` depends on ports, not adapters. A module may import
   another module **only through its public entry point** (package `exports`), never
   its internals.
4. **No cross-module table access.** Each context owns its Postgres schema
   (ADR 0004). Contexts talk via application services (synchronous, in-process) or
   domain events through the **transactional outbox** (asynchronous).
5. **Shared kernel = `platform/kernel`.** Instead of the separate `platform/errors`
   package shown in ACTION_PLAN §4.2, the repo uses `platform/kernel`, which holds the
   minimal cross-cutting primitives every layer may depend on:
   - `Result<T, E>` type for expected failures;
   - the central **error catalog** (stable error codes, no internals leaked to clients);
   - **branded ID types** (`TenantId`, `BrandId`, …);
   - the `Clock` port (no `new Date()` in domain/application);
   - the **UUIDv7 `IdGenerator`** port.
     `platform/kernel` has no I/O and no business logic, so `domain/` code may import it.
     Other `platform/*` packages (config, db, observability, security, audit,
     cost-ledger, agent-runtime, connectors, generation, testing) are infrastructure
     and may not be imported by `domain/`.
6. **One composition root per app** wires dependencies explicitly. No service
   locator, no global singletons.
7. Extracting a module into a separate service requires measured evidence
   (load, deploy cadence, isolation need) and a new ADR.

## Alternatives considered

### Microservices from day one

- **Pros:** independent deploy and scaling per engine; hard runtime boundaries;
  failure isolation; per-service tech choices.
- **Cons:** distributed transactions and eventual consistency everywhere; much more
  infra, CI, observability and on-call work; tenant isolation and audit must be
  re-implemented per service; boundaries frozen before the domain is understood.
- **Why not chosen:** cost and risk far exceed benefit at our team size and load;
  the modular monolith keeps the extraction option open.

### Layered monolith without enforced module boundaries

- **Pros:** fastest to start; least ceremony.
- **Cons:** boundaries erode quickly ("big ball of mud"); domain logic leaks into
  controllers and SQL; extracting a service later becomes a rewrite.
- **Why not chosen:** fails the maintainability priority; boundaries that are not
  enforced by tooling do not survive.

### Serverless functions per feature (e.g. Lambda)

- **Pros:** no servers; pay per use; natural isolation.
- **Cons:** poor fit for long-running Temporal workers and connection-pooled
  Postgres; cold starts; logic scattered across many deployables; local testing
  harder.
- **Why not chosen:** conflicts with ADR 0006 (Temporal workers) and ADR 0010 (Fargate).

### A separate `platform/errors` package (as originally sketched)

- **Pros:** narrow package with a single purpose.
- **Cons:** `Result`, error codes, branded IDs, `Clock` and `IdGenerator` are all
  needed by `domain/` and change together; splitting them into several tiny packages
  multiplies dependency-cruiser rules and imports for no benefit.
- **Why not chosen:** one small, I/O-free shared kernel is simpler to govern.

## Consequences

### Positive

- One deployable per role, one database, one trace: simpler debugging, deploys and
  security review.
- Domain logic is pure and fast to unit-test and mutation-test (ENGINEERING_STANDARDS §6).
- Clear seams (ports, outbox events, module public APIs) make later extraction feasible.

### Negative

- Discipline cost: ports/adapters add files and indirection for simple CRUD.
- A bad deploy or memory leak affects every engine in the same app; mitigated by
  separate `api`/`worker` deployables and Temporal task queues, not eliminated.
- `platform/kernel` is a shared dependency of everything; changes to it need
  careful review and can trigger whole-repo rebuilds.
- Outbox-based integration means eventual consistency between contexts and an
  outbox relay to operate.

## How it is enforced

- **dependency-cruiser** CI gate (`pnpm depcruise`, config `.dependency-cruiser.cjs`):
  layer rules (domain → nothing but `platform/kernel`), no deep imports into other
  modules, no `domain/` imports of `platform/*` except `platform/kernel`, no cycles.
- Package `exports` maps expose only each module's public API; deep imports fail to resolve.
- Database: per-context schemas and grants (ADR 0004) make cross-context table
  access visible in review; CODEOWNERS requires 2 approvals for migrations.
- ESLint/Semgrep rules (ADR 0020) ban `new Date()`/`Date.now()` in domain/application
  code and `process.env` outside `platform/config`.

## Revisit triggers

- A module needs an independent scaling profile or deploy cadence, shown by
  metrics (e.g. it dominates CPU/memory of `apps/worker`, or its releases are
  blocked by unrelated modules repeatedly).
- A context requires a hard isolation boundary for compliance (e.g. a client
  contract mandating separate infrastructure for its data).
- The team grows into multiple autonomous teams with conflicting release cycles.
- `platform/kernel` starts accumulating business logic or I/O → split or move code out.
