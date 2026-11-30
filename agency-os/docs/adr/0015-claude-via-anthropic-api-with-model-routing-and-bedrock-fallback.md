# 0015. Claude via the Anthropic API with model routing; Amazon Bedrock as fallback

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A15, §4.4, §11 R2/R5/R8; ENGINEERING_STANDARDS §5.1, §6 (LLM eval), §7; ADR [0001](0001-typescript-on-nodejs-24-lts.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0008](0008-aws-region-thailand-with-singapore-fallback.md), [0018](0018-opentelemetry-sentry-langfuse-observability.md)

## Context

LLMs power Brand Brain, the claims checker, chat replies on LINE (p95 < 6 s incl.
LLM), content drafts, reports and strategy. Quality in Thai matters, cost per client
must fit unit economics (R8), every call must be traceable and costed, and an outage
of one API must not stop booking conversations. Agents also need a solid SDK for
multi-step tool use (Claude Agent SDK is available for TypeScript, ADR 0001).

## Decision

1. **Primary provider:** Claude through the **Anthropic API**.
2. **Model routing** by task difficulty, configured centrally (not hard-coded per call site):
   - **Claude Opus 5.5** — strategy, complex reasoning, high-stakes drafting;
   - **Claude Sonnet 5.5** — default for general agents;
   - **Claude Haiku 5.5** — high-volume, latency-sensitive or simple tasks
     (classification, tagging, summaries).
     Routing changes are config changes that must pass the agent's eval suite.
3. **Fallback:** **Amazon Bedrock** (Claude models) when the Anthropic API is
   unavailable or rate-limited, behind the same `LlmProvider` port. Fallback is
   automatic for idempotent read/generation calls and visible in traces and the cost ledger.
4. **All LLM access goes through `platform/agent-runtime`**: model router, tool
   allowlist per agent, prompt caching, structured-output validation (Zod),
   redaction of personal data where possible, Langfuse tracing, and a cost-ledger
   entry for every call.
5. **Guardrails:** external content is untrusted data; outputs used downstream are
   schema-validated; outward actions (send, publish, spend) pass approval gates by
   autonomy level and per-tenant per-agent kill switches.
6. Long or multi-step LLM work runs inside Temporal activities (ADR 0006), never
   inside HTTP request handlers beyond the chat-reply budget.

## Alternatives considered

### Multi-provider from the start (OpenAI, Google Gemini, Claude) with a router

- **Pros:** best model per task; price competition; no single-vendor dependence.
- **Cons:** each provider needs its own evals, prompt tuning, safety review, DPA and
  tracing; behaviour differences multiply test cost; abstractions flatten
  provider-specific features (caching, tool use details).
- **Why not chosen:** eval/compliance cost per provider is high; one primary model
  family plus a same-family fallback gives resilience with one eval baseline.

### Amazon Bedrock as primary

- **Pros:** inside AWS perimeter and billing; IAM auth; potentially in-region inference.
- **Cons:** new models and features may reach Bedrock later than the Anthropic API,
  and feature parity can differ; regional model availability varies.
- **Why not chosen as primary:** we want the newest Claude features first. Revisit if
  data-location requirements tighten.

### Claude Platform on AWS (Anthropic-operated, AWS-integrated)

- **Pros:** Anthropic-operated with API parity, procured via AWS.
- **Cons:** another integration path to evaluate; data-location and contract
  terms not yet reviewed by us.
- **Why not chosen now:** not evaluated in detail; candidate to compare with Bedrock
  as the fallback path (TO VERIFY).

### Self-hosted open-weight models (including Thai-tuned models)

- **Pros:** data stays in our perimeter; no per-token fee; tunable.
- **Cons:** GPU infrastructure and MLOps; quality gap on complex reasoning and
  agentic tool use (to be measured by our evals, not assumed); safety work is ours.
- **Why not chosen:** operational cost and quality risk; may be revisited for narrow,
  high-volume tasks.

## Consequences

### Positive

- One model family across agents: one eval baseline, one prompt style, prompt caching benefits.
- Cost control via routing plus per-call cost ledger; per-client caps.
- Resilience to Anthropic API incidents via Bedrock.

### Negative

- Vendor concentration on Anthropic (mitigated, not removed, by the Bedrock path
  serving the same family).
- Prompts and personal data are processed outside Thailand: the Anthropic API's
  `inference_geo` options do not include a Thailand/APAC-only setting (per the
  Claude API reference consulted on 2026-12-01: `global` or `us`). Requires DPA,
  PDPA cross-border assessment, minimisation and redaction.
- Model upgrades change behaviour; every upgrade is gated by evals.
- Fallback adds a second configuration (Bedrock model IDs, regions, quotas) to keep tested.
- **TO VERIFY (W0):** Bedrock availability of Claude Opus 5.5 / Sonnet 5.5 /
  Haiku 5.5 in `ap-southeast-7` and `ap-southeast-1` (or via cross-region inference),
  quotas for our account, and feature parity for what we use (tools, structured
  outputs, prompt caching).

## How it is enforced

- dependency-cruiser: `@anthropic-ai/*` and Bedrock SDK imports allowed only inside
  `platform/agent-runtime` adapters.
- CI **LLM evals** gate (changed packages): each agent ≥ 50 golden cases with
  thresholds; model-routing changes trigger the affected agents' evals.
- Cost ledger and Langfuse traces are written by the runtime wrapper, so no call
  can bypass them; integration tests assert both are recorded.
- Tool allowlists are declared per agent and tested; approval-gate and kill-switch
  tests are part of each agent's suite.
- Chat-reply latency measured against p95 < 6 s with k6 before release.

## Revisit triggers

- Evals show another provider materially better for a task class at acceptable cost.
- Client or regulatory requirement for in-country LLM processing.
- Cost per client from LLM usage exceeds the package budget after routing/caching.
- Bedrock cannot serve our models in a usable region → choose another fallback path.
- Anthropic changes model lineup or pricing in a way that alters the routing table.
