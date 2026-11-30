# 0016. Provider abstraction for image, video and voice generation; providers chosen by bake-off

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A16, §3.2 (item 4), §8.5, §11 R10; ENGINEERING_STANDARDS §2, §5.1, §6; ADR [0012](0012-s3-and-cloudfront-with-kms-for-storage.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md)

## Context

The Content and Media engines need image, video and audio generation/editing
(captions, cut-downs, thumbnails, ad variants). This market changes fast: models,
prices, quality and licence terms shift within months. For client #1 the real
session audio must be used (authenticity); AI does editing, writing and formatting,
not voice imitation. Platform policies on AI-generated content also change (R10).

## Decision

1. All creative generation goes through **`platform/generation`**, which defines
   capability-based ports (e.g. `ImageGenerator`, `VideoEditor`, `Transcriber`,
   `SpeechSynthesizer`) with provider-neutral request/response types.
2. **Providers are adapters**, selected per capability by configuration (per tenant
   if needed). Initial providers are chosen by a **bake-off** per capability, scored
   on: output quality (human-rated rubric incl. Thai text/language), latency, cost per
   asset, licence/commercial-use terms, data handling (training on our inputs: must
   be off), region, and API stability. Results are recorded as an amendment to this
   ADR or a follow-up ADR. No provider is pre-selected here.
3. Every generated asset records **provenance**: provider, model/version, prompt
   reference, input asset IDs, cost, and rights/usage terms (Asset entity), and is
   stored in our S3 (ADR 0012), not only at the provider.
4. **No synthetic voice or likeness of a real person** without that person's
   explicit, recorded consent; brand guardrails (claims checker) apply to generated text overlays.
5. Generation runs in Temporal activities with idempotency keys, cost-ledger
   entries and per-tenant budget caps.

## Alternatives considered

### Commit to one provider per media type now

- **Pros:** less abstraction code; deeper use of provider-specific features.
- **Cons:** locks us in during a period of rapid change; switching later touches
  every engine.
- **Why not chosen:** volatility of the market is the dominant force.

### Aggregator APIs (one API for many models)

- **Pros:** quick access to many models; one bill.
- **Cons:** extra intermediary handling client data; another DPA; terms and
  availability depend on two vendors.
- **Why not chosen as the abstraction:** may be used as an adapter if it wins the bake-off.

### Self-hosted open models on GPUs

- **Pros:** data stays in perimeter; no per-asset fees at scale.
- **Cons:** GPU infrastructure and ops; quality gap vs. hosted leaders varies by
  capability (to be measured); licence terms vary per model.
- **Why not chosen now:** ops cost; can be added as an adapter later.

## Consequences

### Positive

- Swap or A/B providers per capability without changing engines.
- Consistent provenance, cost accounting and rights tracking for every asset.

### Negative

- The abstraction is a lowest-common-denominator risk; provider-specific features
  need capability flags or extension points.
- Bake-offs cost time and money and must be repeated as the market moves.
- Each provider used needs DPA/terms review (training opt-out, data retention, region).

## How it is enforced

- dependency-cruiser: provider SDKs/HTTP clients allowed only in
  `platform/generation` adapters; engines import ports only.
- Contract tests with recorded fixtures for each adapter; shared adapter conformance
  test suite per port.
- Provenance and cost-ledger writes are part of the port wrapper and asserted in tests.
- Review checklist: any voice/likeness feature requires consent evidence and an
  approval gate.

## Revisit triggers

- A provider becomes clearly dominant and stable for a capability for 2+ quarters →
  consider dropping abstraction depth for that capability.
- Provider changes terms (training on inputs, commercial use) or prices materially.
- Platform policy changes on AI-generated content labelling (e.g. C2PA-style
  provenance requirements) → extend provenance output.
