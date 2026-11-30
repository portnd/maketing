# 0018. OpenTelemetry for instrumentation; Sentry for errors; self-hosted Langfuse for LLM tracing

- **Status:** Accepted (metrics/traces/logs backend vendor deferred to a follow-up ADR)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A18, §5 C2; ENGINEERING_STANDARDS §7, §9; ADR [0010](0010-ecs-fargate-with-cloudfront-and-waf.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md)

## Context

We must trace a request from HTTP → Temporal workflow → LLM call → external API with
one correlation ID, alert on SLOs (99.9% API/webhook availability), keep personal
data and secrets out of telemetry, and see every LLM call with prompt, output,
cost, latency and eval score. Observability vendors differ in price and features and
we do not want application code tied to one.

## Decision

1. **OpenTelemetry** SDK for traces, metrics and logs in every service
   (`platform/observability`), exporting OTLP to an **OpenTelemetry Collector** we
   run. Vendor choice is a Collector configuration, not code.
2. **Backend:** Datadog or Grafana Cloud, chosen in a follow-up ADR after a short
   evaluation in W1–W2 (cost model, data region, SLO/alerting features, retention).
   Until then, local/staging use the Collector with a minimal backend.
3. **Logs:** structured JSON; **PII and secret redaction** in the logger before
   export (allowlist of fields, plus pattern-based redaction), and again in the
   Collector as a second layer.
4. **Sentry** for error tracking and frontend monitoring, with PII scrubbing enabled
   and `sendDefaultPii` off; data region chosen deliberately.
5. **Langfuse, self-hosted** on our AWS (ECS) for LLM tracing: prompts, outputs,
   tokens, cost, latency, eval scores. Self-hosting keeps prompts/outputs (which may
   contain client data) inside our perimeter.
6. Alerts are SLO-based (burn rates), not per-error.

## Alternatives considered

### Vendor-native agents/SDKs (e.g. Datadog tracer) directly in code

- **Pros:** richest vendor features with least setup; automatic instrumentation.
- **Cons:** code-level lock-in; switching vendors requires re-instrumentation.
- **Why not chosen:** OTel gives portability; vendors accept OTLP.

### AWS-native only (CloudWatch, X-Ray)

- **Pros:** inside the perimeter; no extra vendor; IAM-integrated.
- **Cons:** weaker cross-service analysis UX and alerting ergonomics; cost can grow
  with log volume; less suited to LLM-specific views.
- **Why not chosen as primary:** may still be the backend for infra-level logs;
  the follow-up ADR can choose it if evaluation favours it.

### Self-hosted Grafana stack (Prometheus/Loki/Tempo) on AWS

- **Pros:** data in perimeter; no per-host fees; open source.
- **Cons:** we operate stateful observability infrastructure (storage, scaling, upgrades).
- **Why not chosen:** operations burden; Grafana Cloud is the managed variant under evaluation.

### Langfuse Cloud or other hosted LLM observability (e.g. LangSmith, Helicone)

- **Pros:** no infrastructure to run; quick start.
- **Cons:** prompts/outputs containing client personal data leave our perimeter;
  additional DPA.
- **Why not chosen:** prompt data sensitivity.

## Consequences

### Positive

- Vendor-neutral instrumentation; backend swap without code changes.
- End-to-end traces across API, workflows, LLM and connectors.
- LLM quality, cost and latency visible per agent and per tenant.

### Negative

- Running the Collector and self-hosting Langfuse are our operational work. Current
  Langfuse self-hosting documentation lists several stateful dependencies
  (Postgres, ClickHouse, a Redis-compatible cache, S3) — **TO VERIFY at setup**; this
  is non-trivial infrastructure.
- Sentry SaaS and the chosen backend process telemetry outside Thailand; redaction
  must be reliable, and DPAs are needed.
- Redaction can hide information useful for debugging; correlation IDs and safe
  fields must carry enough context.
- Two tracing views (OTel backend and Langfuse) to correlate — trace IDs must be
  propagated into Langfuse.

## How it is enforced

- `platform/observability` is the only logger/tracer entry point; ESLint bans
  `console.*` in application code; dependency-cruiser restricts vendor SDKs.
- Unit and property-based tests for the redaction function (known PII patterns,
  secrets, Thai phone numbers/ID formats); integration test asserts no PII in emitted logs.
- `platform/agent-runtime` always writes a Langfuse trace (ADR 0015); tests assert it.
- Definition of Done: logs/metrics/traces present and no PII in logs.

## Revisit triggers

- Backend evaluation complete → write the follow-up ADR (expected W1–W2).
- Telemetry cost exceeds an agreed share of infra spend (set in the follow-up ADR).
- Langfuse self-hosting burden is disproportionate → re-evaluate hosted options
  with contractual data-location guarantees.
- OTel JS SDK gaps for a library we depend on (e.g. Temporal, Fastify) block
  end-to-end tracing.
