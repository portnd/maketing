# 0023. Voyage AI `voyage-4` embeddings (1024-d) in pgvector for Brand Brain retrieval

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §8.1 (Brand Brain); ENGINEERING_STANDARDS §2, §4, §5.1, §7; ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md)

## Context

Brand Brain retrieval (DoD v1: p95 < 150 ms) needs text embeddings for Thai and English brand
material: service documents, websites, FAQs and testimonials. Anthropic offers no embedding
model, so this is a second model provider. Facts below come from docs.voyageai.com, read
2026-12-01. The pricing page said "updated 5 days ago"; the embeddings guide was updated
2026-08-10.

- `voyage-4` is described as "optimized for general-purpose and multilingual retrieval quality".
  It has a 32,000-token context, a default dimension of 1024 (256/512/2048 also available),
  and costs **USD 0.06 per million tokens**, with 200M free tokens per account.
- `voyage-4-large` costs USD 0.12/MTok and `voyage-4-lite` USD 0.02/MTok. The dedicated
  `voyage-multilingual-2` is now listed under "older models".
- Embeddings are unit-normalised, so cosine and dot-product rankings are identical.
  `input_type` (`document` / `query`) adds a retrieval prefix on the provider side.
- A request takes at most 1,000 inputs and 320K tokens for `voyage-4`.
- Errors: 400/401/403 are permanent; 429 and 500/502/503/504 are retryable with backoff.
- Customers can opt out of data storage and training. An admin sets this in the dashboard
  once a payment method is on file, and it gives zero-day retention.

## Decision

1. **Model:** `voyage-4` at **1024 dimensions**, `output_dtype` float. Documents are embedded
   with `input_type: "document"` and queries with `input_type: "query"`.
2. **Transport:** plain HTTPS (`fetch`) from `platform/agent-runtime` with a Zod-validated
   response. We do not use a vendor SDK, which keeps one dependency out of the supply chain.
   Only `agent-runtime` may call model providers (ESLint, ADR 0015).
3. **Spend:** every embedding request passes the same fail-closed tenant budget check as
   generation. Its cost is recorded in the cost ledger (provider `voyage`, list price,
   rounded up). Free-token credits are ignored on purpose: the ledger shows list cost, and the
   monthly reconciliation follow-up accounts for credits.
4. **Storage:** `brand_brain.document_chunks.embedding vector(1024)` with an **HNSW** index
   (`vector_cosine_ops`). Rows carry the model name so a future model change can re-embed
   side by side.
5. **Where it runs:** document embedding is network I/O, so it runs in a Temporal activity
   triggered by the outbox. It never runs inside a database transaction or an HTTP request.
   Query embedding happens on the request path, before the read transaction opens.
6. **Data protection:** the Voyage account must be opted out of storage/training before any
   client data is sent (**TO VERIFY**, Founder, before the first real ingestion). Prompts
   and embeddings are processed outside Thailand, which extends risk R11 (PDPA cross-border).

## Alternatives considered

### `voyage-4-large`

- **Pros:** the best quality in the family.
- **Cons:** twice the price, and a 120K token-per-request limit.
- **Why not chosen:** no measured quality gap on our data yet. The retrieval eval will decide;
  switching means a re-embed, which rows carry the model name to support.

### OpenAI / Cohere / Google embeddings

- **Pros:** mature multilingual models.
- **Cons:** a third vendor relationship and DPA, and in OpenAI's case a provider that the
  ESLint boundary deliberately excludes.
- **Why not chosen:** Voyage is the embedding provider Anthropic's documentation points to,
  and its price and quality are competitive. Revisit only on eval evidence.

### Self-hosted open-weight model (e.g. `voyage-4-nano`, multilingual E5)

- **Pros:** data stays in our VPC, with no per-token cost.
- **Cons:** GPU or CPU inference to operate, scale and patch. Latency adds to the p95 budget.
- **Why not chosen:** operational cost now outweighs the benefit. This is the first option to
  revisit if the PDPA review rules out cross-border processing.

## Consequences

### Positive

- One indexable vector column inside the tenant's RLS boundary, with no separate vector store.
- Each embedding call is budgeted, traced and recorded like every other model call.

### Negative

- A second model vendor, with its own DPA, key rotation and outage mode. While Voyage is down,
  ingestion queues up and search returns DEPENDENCY_UNAVAILABLE.
- Changing the model or dimension means re-embedding every chunk.

## How it is enforced

- ESLint `no-restricted-imports` keeps provider access in `agent-runtime`.
- Integration tests run against the real schema: dimension mismatches fail at insert time.
- The tenant isolation suite covers the `brand_brain` schema.
- Cost-ledger tests assert a ledger entry for every embedding request.

## Revisit triggers

- The retrieval eval (recall@5 on the golden set) falls below its threshold with `voyage-4`.
- Voyage changes pricing, retention terms or regional processing in a way that affects PDPA.
- The PDPA cross-border review (R11) requires in-country processing.

## Amendment — 2026-12-01: offline `local-hash-v1` for development and demos

`agent-runtime` also has `local-hash-v1`: a deterministic feature-hashing embedder (Latin words
plus character trigrams, 1024-d, unit length) with no provider and no cost. It exists so the
demo (`pnpm demo`) and local development work without a Voyage key. Rows it produces carry
`embedding_model = 'local-hash-v1'` and cost-ledger provider `local`, so they can never pass for
real embeddings. Production wiring (`apps/worker`) never selects it: without `VOYAGE_API_KEY` the
worker fails closed with `CONFIG_INVALID`, and production config requires the key.
