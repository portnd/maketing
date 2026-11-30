# 0001. TypeScript on Node.js 24 LTS for the whole system; Python only for the ML service

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A1; ENGINEERING_STANDARDS §3; ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md), [0021](0021-pnpm-turborepo-monorepo-on-github.md)

## Context

Agency OS has an API, background workers (durable workflows), LLM agents, two web
frontends and many platform connectors (LINE, Meta, Google, TikTok). The workload
is I/O-bound: most wall-clock time is spent waiting on LLM calls, platform APIs and
the database, not on CPU. The team is small, so moving people between frontend,
backend and agent work must be cheap.

The Founder compared Kotlin/Java, Go, Python and TypeScript and confirmed
TypeScript on 2026-12-01. Facts checked on that date:

- **Claude Agent SDK** is officially available only for TypeScript and Python.
  (The base Anthropic API client exists in more languages; the Agent SDK does not.)
- **Temporal TypeScript SDK** officially supports Node.js. Bun and Deno are not
  supported runtimes for it, so the runtime is Node.js.
- **LINE** (Messaging API) and **Meta** (Marketing / Business SDK) publish official
  Node.js SDKs.
- **Google Ads** has **no official Node.js client library**. Official clients exist
  for other languages (e.g. Java, Python).

## Decision

1. **Language:** TypeScript for every app, module and platform package
   (`apps/*`, `modules/*`, `platform/*`). Python is allowed **only** in
   `services/ml/` (forecasting, scoring), behind an HTTP/queue boundary.
2. **Runtime:** **Node.js 24 LTS**, pinned by `.nvmrc` (`24`) and
   `package.json` `engines` (`>=24.11.0 <25`) with `engineStrict: true` in
   `pnpm-workspace.yaml`. Installed and verified on 2026-12-01: Node.js 24.22.3.
   No Bun or Deno in production paths.
3. **Compiler:** **TypeScript 6.0.x** (6.0.3 on 2026-12-01), exact-pinned
   (`saveExact: true`). **Not 7.x**: typescript-eslint 8.74 declares support only
   for `typescript >=4.8.4 <6.1.0`, and the strict type-aware lint rules
   (ENGINEERING_STANDARDS §3) are non-negotiable.
4. **Module system:** ESM (`"type": "module"`, `module`/`moduleResolution: nodenext`),
   strict compiler options as in `tsconfig.base.json`.
5. **Google Ads:** call the **Google Ads REST API** directly through a connector
   adapter in `platform/connectors`, with **types generated** from Google's published
   API discovery/schema documents and **contract tests** against recorded fixtures
   (ENGINEERING_STANDARDS §6, Contract row). No unofficial community client in
   production.

## Alternatives considered

### Kotlin/Java (JVM)

- **Pros:** strong static typing and mature tooling; official Google Ads Java
  client; mature Temporal Java SDK; excellent observability and profiling; large
  enterprise hiring pool.
- **Cons:** no official Claude Agent SDK; frontend stays TypeScript, so two
  languages and two toolchains; heavier containers and slower cold starts on
  Fargate; LINE/Meta SDK coverage for JVM is not the primary target of those
  vendors.
- **Why not chosen:** agent work is the core product and the Agent SDK is
  TS/Python only; a single language across frontend/backend/agents outweighs JVM
  tooling advantages for an I/O-bound system.

### Go

- **Pros:** simple static binaries, low memory, predictable performance, strong
  concurrency model; Temporal's Go SDK is mature.
- **Cons:** no official Claude Agent SDK; no official Google Ads Go client either;
  less expressive type system for domain modelling (no sum types), more
  boilerplate for validation; frontend stays TypeScript.
- **Why not chosen:** Go's runtime advantages matter little for an I/O-bound
  workload, and it gains nothing on SDK coverage.

### Python everywhere

- **Pros:** official Claude Agent SDK; official Google Ads Python client; best ML
  ecosystem; Temporal Python SDK exists.
- **Cons:** type checking is optional and weaker in practice than `tsc` strict;
  frontend still needs TypeScript; async ecosystem is split between sync and async
  libraries; packaging/dependency management is more fragmented.
- **Why not chosen:** two languages anyway (frontend), and weaker compile-time
  guarantees for business logic. Python stays where it is clearly best: ML.

### TypeScript on Bun or Deno

- **Pros:** faster startup and built-in tooling.
- **Cons:** not an officially supported runtime for the Temporal TypeScript SDK.
- **Why not chosen:** Temporal is a core dependency (ADR 0006).

### TypeScript 7.x (native compiler)

- **Pros:** much faster type checking (vendor claim; not measured by us).
- **Cons:** outside typescript-eslint 8.74's supported range; type-aware lint
  rules would break or be unsupported.
- **Why not chosen:** lint strictness is a mandatory gate; speed is not.

## Consequences

### Positive

- One language and one toolchain across API, workers, agents and frontends;
  shared Zod schemas and types end to end.
- First-party SDKs for Claude Agent SDK, Temporal, LINE and Meta.
- Large talent pool; Claude and the team can move between layers freely.

### Negative

- Google Ads integration is our own code: we own type generation, pagination,
  error mapping, retry and API-version upgrades. This is extra work and a
  contract-test burden.
- Node.js is single-threaded per process: CPU-heavy work (media processing,
  large report rendering) must be pushed to worker processes, separate services
  or `services/ml`, never done on the API event loop.
- Holding TypeScript at 6.0.x means we will not get TS 7 compiler speed until the
  lint ecosystem catches up.
- Python in `services/ml` is a second toolchain with its own CI, lint and tests.

## How it is enforced

- `.nvmrc`, `engines` + `engineStrict: true`: install fails on the wrong Node major.
  CI uses the version from `.nvmrc`.
- `typescript` is exact-pinned in the root `package.json`; Renovate must not
  auto-merge a TypeScript minor/major (grouped with typescript-eslint, see ADR 0020).
- `strictPeerDependencies: true` makes an unsupported typescript/typescript-eslint
  combination fail at install time.
- CI gates `typecheck` and `lint` (`--max-warnings=0`) on every PR.
- dependency-cruiser and review: no `.py` outside `services/ml/`; no Google Ads
  community client in any `package.json` (review via CODEOWNERS on
  `platform/connectors`).

## Revisit triggers

- typescript-eslint releases a version whose supported range includes TypeScript 7
  → upgrade TypeScript and evaluate `tsgo` for faster `typecheck`.
- Node.js 24 approaches end of maintenance (check the Node.js release schedule)
  → plan the move to the next LTS.
- Temporal officially supports another runtime (Bun/Deno) **and** a measured need
  exists (e.g. cold start or memory cost).
- Google publishes an official Node.js Google Ads client → replace the REST adapter.
- Claude Agent SDK ships officially for another language we would otherwise prefer.
- CPU-bound work in the TypeScript services becomes a measured bottleneck that
  worker isolation cannot fix.
