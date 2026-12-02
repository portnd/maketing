# 0019. Testing stack: Vitest, Testcontainers, Playwright, fast-check, Stryker, k6 and an LLM eval harness

- **Status:** Accepted; amended by [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md) (LLM evals run on demand in `llm-evals.yml`, not as a CI gate)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A19; ENGINEERING_STANDARDS §6, §8.1, §10; ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md)

## Context

ENGINEERING_STANDARDS §6 requires every function to ship with tests, coverage
≥ 85% overall and ≥ 95% for domain packages, mutation score ≥ 80% for domain,
no DB mocks in integration tests, deterministic tests (injected `Clock`/`Random`),
tenant-isolation and authorization suites, contract tests for connectors, E2E for
key journeys, performance tests, and ≥ 50-case evals per agent. One coherent
toolset is needed across TypeScript packages.

## Decision

| Layer            | Tool                                  | Notes                                                                         |
| ---------------- | ------------------------------------- | ----------------------------------------------------------------------------- |
| Unit             | **Vitest**                            | ESM/TypeScript-native; coverage via V8 provider                               |
| Property-based   | **fast-check**                        | money, scheduling/availability, dedupe, parsers, audit hash chain             |
| Integration      | **Vitest + Testcontainers**           | real `pgvector/pgvector:pg17`, Valkey, Temporal test environment; no DB mocks |
| Tenant isolation | Vitest suite in `platform/testing`    | auto-discovers tables with `tenant_id`                                        |
| Authorization    | Vitest suite per endpoint             | allowed and denied cases                                                      |
| Contract         | **MSW** recorded fixtures             | per connector; scheduled smoke tests against real APIs in staging             |
| E2E              | **Playwright**                        | LINE booking, approvals, reports                                              |
| Performance      | **k6**                                | key endpoints/workflows before an engine is released                          |
| Mutation         | **Stryker** (Vitest runner)           | domain packages, nightly                                                      |
| LLM eval         | in-house **eval harness** in `evals/` | golden datasets ≥ 50 cases per agent, thresholds in CI                        |

Shared fixtures, factories, fake `Clock`/`Random`/`IdGenerator` live in `platform/testing`.

## Alternatives considered

### Jest instead of Vitest

- **Pros:** most widely used; huge ecosystem; mature mocking.
- **Cons:** ESM and TypeScript support need extra configuration/transforms; slower
  startup in our setup (not benchmarked by us).
- **Why not chosen:** we are ESM-first (ADR 0001); Vitest works natively.

### Node.js built-in test runner

- **Pros:** zero dependencies; stable in Node 24.
- **Cons:** less ecosystem (coverage thresholds, Stryker/IDE integration, watch UX).
- **Why not chosen:** tooling integration matters more than zero deps.

### Mocked DB / in-memory Postgres substitutes (e.g. pg-mem)

- **Pros:** fast; no Docker needed.
- **Cons:** cannot faithfully reproduce RLS, policies, pgvector, locking or planner
  behaviour — the things we most need to test.
- **Why not chosen:** forbidden by ENGINEERING_STANDARDS §6.

### Cypress instead of Playwright

- **Pros:** strong interactive debugging UX.
- **Cons:** narrower multi-browser/multi-tab support; different execution model.
- **Why not chosen:** Playwright fits multi-context flows (staff + client approvals).

### Hosted eval platforms instead of an in-house harness

- **Pros:** UI, dataset management, collaboration.
- **Cons:** golden datasets contain client data; vendor lock-in; CI integration varies.
- **Why not chosen:** harness stays in repo; scores are also pushed to self-hosted
  Langfuse (ADR 0018) for visibility.

## Consequences

### Positive

- One runner (Vitest) for unit, property, integration and isolation tests.
- Real-dependency integration tests catch RLS, migration and workflow bugs mocks would miss.
- Mutation testing measures test quality, not just coverage.

### Negative

- Docker required locally and in CI; integration tests are slower and need
  container caching/parallelisation.
- Mutation testing is expensive — nightly only, may need per-package scoping.
- LLM evals cost money per run and are non-deterministic; thresholds need
  statistical care (repeated runs, confidence margins), not single-run pass/fail.
- Recorded contract fixtures go stale when platforms change; scheduled staging
  smoke tests are required to detect drift.

## How it is enforced

- CI gates (ENGINEERING_STANDARDS §8.1): `unit` → `integration` → `coverage gate`
  (thresholds in Vitest config; must not decrease vs. `main`) → `LLM evals` for
  changed packages.
- Nightly workflow runs Stryker with the ≥ 80% domain threshold; failures open an issue.
- PRs without tests for changed functions are rejected at review (Definition of Done).
- Flaky tests are quarantined only with an issue and fixed within 24 h.

## Revisit triggers

- CI duration consistently above an agreed budget (to set once the pipeline runs)
  → parallelise, shard or split suites.
- A tool loses support for our Node/TypeScript line (ADR 0001).
- Eval noise makes the gate unreliable → change scoring method or thresholds.

## Amendment — 2026-12-01 (Sprint 4): the eval harness in practice

- **Harness:** `platform/evals` provides JSONL dataset parsing (strict schemas, unique ids),
  `runEval` (bounded concurrency, errors count as failures), `checkThreshold` (overall, per-tag
  and minimum case count, default 50), a content-free Markdown report, and a capped,
  database-free spend guard.
- **Suites live with their agent:** `modules/<module>/evals/<suite>.jsonl` + `<suite>.suite.ts`
  (schemas, grader, threshold), run by `modules/<module>/scripts/eval-*.ts`. Dataset integrity
  (size, balance, category coverage, injection cases) is a normal unit test that runs on every
  `pnpm verify`, with no model calls.
- **First suite:** `brand_brain.claims_check`, 60 cases (mostly Thai). Gate: ≥ 90% overall,
  ≥ 95% on copy that must be flagged, 100% on prompt-injection cases. The dataset is a draft until
  legal counsel and the Creative Director review it.
- **CI:** job `LLM evals` runs `pnpm evals` with a USD 2 cap per run. Until the
  `ANTHROPIC_API_KEY` repository secret exists, the job passes with a visible warning; once the
  secret is set, a score below threshold fails the PR. Pull requests from forks skip the job
  (no secrets).
