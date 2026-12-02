# 0025. AI profile extraction as background jobs, and testimonial redaction at ingest

- **Status:** Accepted; amended by [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md) (the worker key is optional; profiles are drafted in agent chat over MCP)
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §8.1; ENGINEERING_STANDARDS §4.4, §5, §6; ADR [0006](0006-temporal-cloud-for-durable-workflows.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md), [0024](0024-brand-brain-http-api-authorization-and-erasure.md); `docs/data-catalog.md`

## Context

The profile extractor drafts a brand profile from the brand's documents with one reasoning-tier
call. Measured runs take 30 to 90 seconds, which is longer than the API's 30-second request
timeout, and the call costs money: it must be retried with care and never twice by accident.
Onboarding client #1 needs it reachable from the API.

Separately, testimonials come from the brand's customers and often carry phone numbers, e-mail
addresses or LINE handles. Until now these went into storage, embeddings and model prompts as
written. The data catalog listed redaction as a follow-up.

## Decision

### Extraction runs as a job

1. `POST /v1/tenants/{t}/brands/{b}/profile-extractions` (`brand.write`) records a job in
   `brand_brain.profile_extractions` and publishes `brand_profile.extraction_requested` through
   the outbox, in one transaction. It answers **202** with the job. A partial unique index allows
   **one pending job per brand**: a repeated or concurrent request returns the pending job with
   **200**, so a double click never pays for two extractions.
2. The worker starts workflow `brandProfileExtraction` (id `brand-profile-extraction-<job>`,
   duplicates rejected). Activity `runProfileExtraction` works in three steps:
   - It reads the job and the corpus in a short transaction. Size limits are checked from
     metadata first: at most 40 documents and 120,000 characters, else `too_much_content`; an
     empty corpus fails with `no_documents`.
   - It calls the model **with no transaction open**.
   - It stores the draft and completes the job in one transaction, unless the job settled
     meanwhile.
3. Document text is not stored twice. The runner rebuilds each document from its chunks with
   `joinChunks`, which drops the overlap that chunking carried between chunks. Property tests
   show that no word is lost or repeated.
4. Retries: provider outages, throttling and invalid output retry up to 5 times with backoff,
   10 minutes per attempt. Everything else fails the job at once with
   `extraction_failed: <CODE>`: no budget, no key, a refusal, bugs. Jobs never stay pending.
5. The result is always a **draft** by actor `agent:brand_brain.profile_extract`. A person
   approves it through the existing approval route. `GET …/profile-extractions/{id}` reports the
   status and the draft version.
6. The worker needs `ANTHROPIC_API_KEY` (required in production). Without it, a fail-closed
   gateway fails jobs with `CONFIG_INVALID`.
7. Route-level rate limits (documents, searches, extractions) are configuration with production
   defaults, not constants, so tests and environments can set them.

### Testimonials are redacted before anything else sees them

- `prepareDocument` redacts documents of kind `testimonial` after normalising and before
  hashing, chunking and storing. It replaces e-mails, Thai phone numbers (`0…`, `+66…`, with
  separators), Thai national IDs (mod-11 check digit), card numbers (13–19 digits, Luhn) and LINE
  handles with placeholders such as `[redacted-phone]`.
- **Other kinds are not redacted**: a brand's own phone number and LINE account must stay
  answerable.
- Names are not redacted by rule. Thai has no word boundaries, so "คุณ" + name cannot be told
  apart from words like "คุณภาพ". Policy (initials only) and human review cover names.
- Only the count of redacted items goes into the audit event. The scanners are single linear
  passes, not backtracking regular expressions, so a hostile 1M-character input costs linear time.
- Redaction is idempotent. Re-ingesting already redacted text yields the same hash, so
  duplicates are still detected.

### Profile extraction eval

- 50 cases over 50 fictional businesses, wellness and not, Thai and English. Grading is
  deterministic:
  - offers and exact prices;
  - no price the documents do not state;
  - service areas and languages;
  - prohibited claims for every wellness brand;
  - the customer's given name and phone number never copied into the profile.
- Gates: 90% overall, 100% on `privacy` and `no_invention`.
- CI runs it on `main` and on pull requests that touch the extractor, the profile schema, its
  dataset, the runtime or the harness. A run costs about USD 1.70, capped at USD 4.

## Alternatives considered

### Run extraction inside the HTTP request

- **Pros:** simpler; no job table.
- **Cons:** exceeds the request timeout; a client retry pays twice; ENGINEERING_STANDARDS §4.4
  forbids long work on the request path.
- **Why not chosen:** a job with an idempotent request is the standard pattern here (embedding
  works the same way).

### Store each document's full text next to its chunks

- **Pros:** no rebuild step.
- **Cons:** the same personal data stored twice, and erasure must remember a second copy.
- **Why not chosen:** chunks already hold every word; `joinChunks` is pure and tested.

### Redact with a model (NER) instead of rules

- **Pros:** could catch names.
- **Cons:** sends the unredacted text to a model provider first, which is the exposure redaction
  exists to avoid. It is also nondeterministic and costs per document.
- **Why not chosen:** deterministic rules for structured identifiers now. A local NER model is
  the revisit option if names prove to be a real leak.

## Consequences

### Positive

- One request drafts a profile from a brand's documents, safely retried, with no duplicate spend.
- Customer contact details in testimonials never reach storage, embeddings or a model.
- All three Brand Brain agents now have golden evals in CI.

### Negative

- Names in testimonials still rely on policy and review.
- The eval's corpora are templated; real client material will be harder. The Creative Director
  should add real (anonymised) cases.

## How it is enforced

- A partial unique index, CHECK constraints tying status to version and reason, RLS, and
  isolation tests cover the new table.
- Worker tests run the workflow on a real Temporal test server, including outages, permanent
  failures and duplicate delivery.
- Property tests cover `joinChunks` (no word lost or repeated) and redaction (idempotent).
- The `LLM evals` CI job blocks merges when a suite misses its threshold.

## Revisit triggers

- Brands outgrow 40 documents or 120,000 characters: summarise per document first, or select.
- A leaked customer name is found in stored data: add local NER redaction.
- Extraction cost or latency becomes a problem: measure a cheaper tier against the eval.
