# 0015. Claude via the Anthropic API with model routing; Amazon Bedrock as fallback

- **Status:** Accepted; amended by [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md) (agent chat over MCP does the reasoning; server-side calls are optional)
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

## Amendment — 2026-12-01 (Sprint 3): `platform/agent-runtime`

The runtime is the only package allowed to import a model SDK (ESLint
`no-restricted-imports`). What it implements:

- **Routing by tier, not model ID:** `reasoning` → `claude-opus-5-5` (effort `high`),
  `standard` → `claude-sonnet-5-5` (`medium`), `bulk` → `claude-haiku-5-5` (`low`). Effort is
  always sent explicitly because model defaults differ (Opus 5.5 and Haiku 5.5 default to
  `medium`). Thinking is left on the models' adaptive default (it cannot be disabled on Opus 5.5).
- **Refusal fallback on by default:** beta `server-side-fallback-2026-07-01` with
  `fallbacks: "default"`; a model without fallbacks simply runs alone.
- **Fail-closed spend:** every call checks the tenant budget first, then records cost from
  the provider's own `usage.iterations` — each iteration (including a fallback model's) priced
  at its own rates, in integer micro-USD, rounded up. Unusable answers (refusal, truncation,
  schema mismatch) are still recorded because their tokens were billed. A model missing from the
  price table is priced at the most expensive tier and flagged `tokens_estimated_price`.
- **Prices** come from the Claude API reference (cached 2026-11-03) and live in code
  (`PRICING_AS_OF`); a price change is a reviewed code change. **Monthly reconciliation** against
  Anthropic's Usage & Cost API is a follow-up.
- **Prompt-injection defence:** third-party content is fenced in `<untrusted_document>` elements
  with an explicit data-not-instructions policy, never interpolated into the system prompt, and
  attempts to break out of the fence are neutralised.
- **Structured output** through `client.beta.messages.parse` + `betaZodOutputFormat`, then
  re-validated with the same Zod schema.
- **Tracing:** one `agent.generate` span per call with `gen_ai.*` attributes, tenant, purpose and
  cost — never prompt or completion content.
- **Data residency:** prompts are processed outside Thailand (R11 in ACTION_PLAN.md) — PDPA
  cross-border review is still open.
