# 0006. Temporal (Temporal Cloud) for durable workflows

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A6, §4.1, §4.4; ENGINEERING_STANDARDS §4.4, §7; ADR [0001](0001-typescript-on-nodejs-24-lts.md), [0014](0014-secrets-manager-and-kms-envelope-encryption.md)

## Context

Most valuable work in Agency OS is long-running and failure-prone: multi-step agent
runs, waiting days for a human approval (autonomy L1/L2), daily data syncs with
backfill, booking reminders, outbound sequences, sagas across platforms (book →
charge deposit → confirm). ENGINEERING_STANDARDS §7 requires anything over 1 s or
touching an LLM/external API to run asynchronously. We need retries, timers,
human-in-the-loop signals, idempotency and visibility, and they must survive deploys
and crashes.

## Decision

1. **Temporal** is the only mechanism for durable/background work. Workflows and
   activities live in `modules/*/interface/`; `apps/worker` is the composition root.
2. **Temporal Cloud** (managed) for staging and production; Temporal dev server in a
   container for local development and the Temporal test environment for integration tests.
3. **TypeScript SDK on Node.js** (ADR 0001).
4. **Payload encryption:** a custom payload codec encrypts workflow/activity payloads
   with keys from AWS KMS (ADR 0014) before they leave our AWS perimeter, so Temporal
   Cloud stores only ciphertext. A codec server for the Temporal UI runs inside our perimeter.
5. Human approvals are **signals**; time-based work uses **timers/schedules**;
   multi-platform operations use **sagas** with compensations.
6. Activities are idempotent (idempotency keys passed to external APIs where
   supported). Workflow code is deterministic; all I/O is in activities.
7. Kill switch and budget guardrails are checked inside workflows before any
   activity that sends, publishes or spends (ACTION_PLAN §4.4).

## Alternatives considered

### Self-hosted Temporal (on ECS/EKS)

- **Pros:** data stays fully inside our AWS account; no Temporal Cloud fee.
- **Cons:** we operate a stateful distributed system (frontend/history/matching
  services plus its own database), upgrades, scaling and on-call.
- **Why not chosen:** operational burden is large for a small team; payload
  encryption addresses most of the data-location concern. Fallback if Temporal Cloud
  cannot meet a region/compliance requirement.

### AWS Step Functions

- **Pros:** fully managed, inside AWS and our perimeter; IAM-native; visual
  workflows; no extra vendor.
- **Cons:** workflow logic in a JSON/YAML state language rather than TypeScript;
  harder unit testing and code reuse; human-in-the-loop via task tokens is clunkier;
  per-transition pricing for chatty workflows; local development is weaker.
- **Why not chosen:** workflows-as-code with full TypeScript testability fits our
  standards better.

### Queue-based jobs (BullMQ on Valkey, SQS + consumers)

- **Pros:** simple, cheap, well known; no new platform.
- **Cons:** durability of multi-step state, timers, signals, sagas and replay must
  be hand-built; failure handling becomes bespoke per job.
- **Why not chosen:** we would rebuild a worse workflow engine.

### Postgres-backed job queues (pg-boss, Graphile Worker)

- **Pros:** transactional enqueue with business data; no extra infrastructure.
- **Cons:** same lack of durable multi-step orchestration; adds load to the primary
  database.
- **Why not chosen:** same as above; the outbox relay may still use Postgres.

### Hosted durable-execution services (e.g. Inngest, Trigger.dev)

- **Pros:** good TypeScript developer experience; quick start.
- **Cons:** younger platforms; smaller enterprise track record; data handling and
  region options must be evaluated per vendor.
- **Why not chosen:** Temporal is the more established standard for long-running,
  human-in-the-loop workflows.

## Consequences

### Positive

- Retries, timeouts, timers, signals and history are built in and survive crashes/deploys.
- Approval gates and kill switches become explicit, testable workflow steps.
- Full execution history aids debugging and audit.

### Negative

- Determinism constraints: workflow code cannot do I/O, use `Date`/`Math.random`
  directly, or change shape without versioning (patching / worker versioning).
- A second vendor holds (encrypted) operational data outside AWS; requires DPA and
  PDPA review.
- Payload codec + KMS adds latency and a key-management dependency; losing key
  access makes histories unreadable.
- Learning curve for the team.
- **TO VERIFY (W0):** Temporal Cloud region availability near Thailand
  (`ap-southeast-7` or `ap-southeast-1`), private connectivity options from our
  VPCs, and contract/DPA terms.

## How it is enforced

- The Temporal TypeScript SDK runs workflows in an isolated sandbox that rejects
  non-deterministic APIs at runtime.
- CI integration tests use the Temporal test environment (time-skipping); **replay
  tests** of recorded histories guard against non-deterministic changes.
- dependency-cruiser: workflow files may not import infrastructure adapters or
  network clients; only activities may.
- ESLint/Semgrep: no ad-hoc `setTimeout`/cron-style background jobs in `apps/api`.
- Review checklist (Definition of Done): new external side effects go through an
  activity with idempotency and an approval/kill-switch check.

## Revisit triggers

- Temporal Cloud cannot serve a region/compliance requirement (W0 check, or a client contract).
- Temporal Cloud cost per workflow becomes a material share of cost per client
  (measured via cost ledger).
- The TypeScript SDK drops support for our Node.js LTS line.

## Amendment — 2026-12-01 (Sprint 3): `apps/worker`

- One worker process runs the Temporal worker **and** the outbox relay; the relay's
  `EventPublisher` turns outbox events into workflow starts/signals.
- **Approval gate workflow** (`approvalGate`): waits for an `approval_decided` signal or the
  request's deadline; on timeout it asks the database (single source of truth) to expire the
  request, so a decision that beat the deadline wins.
- **Idempotent delivery:** gates are started with `WorkflowIdReusePolicy.REJECT_DUPLICATE` and a
  deterministic workflow ID per approval; decisions use `signalWithStart`. Redelivered events
  and decisions for finished gates are acknowledged, not retried. Malformed payloads throw so the
  outbox dead-letters them.
- **Pre-bundled workflow code** (`dist/workflow-bundle.js`, built in `pnpm build`): production
  runs exactly the code that was tested; sources are bundled only in local runs and tests.
- **Determinism is tested** by replaying recorded histories (`Worker.runReplayHistory`).
- The process owns shutdown (`Runtime.install({ shutdownSignals: [] })`): relay first, then the
  worker, then connections.
- **Image hygiene:** the worker image drops `@temporalio/core-bridge`'s vendored Rust sources and
  non-Linux binaries (smaller image; removes source-only dependencies such as `aws-smithy-json`
  that are not compiled into the module).
