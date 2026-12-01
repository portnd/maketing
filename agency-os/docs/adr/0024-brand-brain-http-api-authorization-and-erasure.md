# 0024. Brand Brain HTTP API: permissions, PDPA erasure and answer evals

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §8.1, §8.3 (Conversation Engine DoD); ENGINEERING_STANDARDS §2, §3, §5, §6; ADR [0003](0003-fastify-zod-rest-openapi-3-1.md), [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0019](0019-testing-stack.md), [0023](0023-voyage-ai-embeddings-for-brand-brain-retrieval.md); `docs/data-catalog.md`

## Context

Brand Brain had a service, a worker and agents, but no way for people to use it: the team and
the client need to create a brand, add and remove documents, search and approve the brand profile.
Three questions needed an answer before exposing it over HTTP:

1. Who may do what. The roles in `core.memberships` cover the agency and the client side, and the
   ACTION_PLAN asks that the client and the Creative Director approve the profile.
2. How a customer's PDPA erasure request is carried out. The data catalog said documents must be
   deletable with their chunks and embeddings, but nothing could delete them.
3. How we know the customer-facing answer agent behaves. Only the claims checker had a golden eval.

## Decision

### Endpoints

Twelve tenant-scoped routes under `/v1/tenants/{tenantId}/brands`, documented in `openapi.json`:
list/create/get brands; list/add documents; erase a document; search; list profile versions,
save a draft, read one version, read the approved one, approve a version.

- **Document text and search queries travel only in request bodies**, never in URLs, so they
  stay out of access logs and proxies. Search is therefore `POST …/search`.
- **Paging is keyset on UUIDv7 ids** (time-ordered), using existing composite indexes; cursors are
  opaque and only move within the caller's tenant, which RLS enforces anyway.
- **Adding a document returns 201 when new and 200 when the same content already exists**
  (idempotent ingestion). The route accepts bodies up to 4 MiB, enough for the 1M-character
  document limit in Thai (3 bytes per character in UTF-8).
- **Per-route rate limits** on document upload (60/min) and search (120/min) sit under the global
  limit. Every search also passes the tenant budget, which is the hard stop.

### Permissions (deny by default)

| Permission              | Granted to                                                    |
| ----------------------- | ------------------------------------------------------------- |
| `brand.read`            | every role, including `client_viewer` and `engineer`          |
| `brand.write`           | `agency_owner`, `strategist`, `creative`, `client_admin`      |
| `brand.profile.approve` | `agency_owner`, `creative`, `client_admin`, `client_approver` |
| `brand.erase`           | `agency_owner`, `client_admin`                                |

Engineers operate the platform and do not author or approve client material. The client is the
data controller, so its admin may erase; the agency owner acts on a client's written instruction.
Approval records the caller as approver, never a user named in the request.

### PDPA erasure

- Migration 0011 grants `DELETE` on `brand_brain.documents` and `document_chunks` only. Chunks
  and their embeddings go with the document through the existing `ON DELETE CASCADE`. Brands and
  profiles stay non-deletable: removing them is offboarding, a separate use case.
- `BrandBrainService.eraseDocument` locks the row, deletes it, appends an audit event and an
  outbox event in the same transaction. The reason is a **closed list** (`data_subject_request`,
  `client_request`, `retention_expired`, `ingested_in_error`): free text could carry personal
  data into the append-only audit log, which only ever holds the document id and counts.
- A worker that is still embedding an erased document sees `NOT_FOUND` and ends with outcome
  `erased`, instead of failing or retrying.
- Derived data is not touched automatically. If an approved profile relied on erased text, it is
  re-extracted and re-approved. Backups age out with their retention window; restores replay the
  audit log's erasures (runbook follow-up).

### Answer agent eval and invariants

- `brand_brain.answer` gets a 65-case golden eval on a fictional corpus that is not the demo
  brand. It includes an injected instruction inside a review and in questions. Grading is
  deterministic: handoff decision, citations, required facts, banned phrases and language. It
  does not use a model judge. The gates are 90% overall and **100% on `must_handoff`,
  `injection` and `no_invention`**, matching the Conversation Engine DoD (no invented information,
  every due handoff).
- A non-handoff answer must cite at least one retrieved source. One without is regenerated once,
  then refused as `MODEL_OUTPUT_INVALID`.
- Questions about the customer's own health always hand off. The first live run caught the agent
  answering "will it cure my insomnia" itself while quoting a testimonial about sleeping better.
- The claims checker now writes its explanations in Thai, for the content writers who act on them.
  Its grader fails a correct flag whose explanation is not in Thai.
- CI runs the evals on every push to `main`, and on pull requests that touch agents, prompts, the
  runtime, the harness, datasets or dependencies. Each run costs about USD 0.75 and is capped at
  USD 2 per suite.

## Alternatives considered

### `DELETE` with a JSON body for the erasure reason

- **Pros:** keeps the reason out of the URL.
- **Cons:** request bodies on DELETE are poorly supported by proxies and clients.
- **Why not chosen:** the reason is a closed enum, not personal data, so a query parameter is safe.

### Soft delete (a `deleted_at` column)

- **Pros:** reversible.
- **Cons:** the text and embeddings would remain, which is not erasure under PDPA, and every query
  would need a filter that RLS does not give us.
- **Why not chosen:** erasure must remove the data; the audit log records that it happened.

### A model judge for the answer eval

- **Pros:** can judge tone and paraphrased facts.
- **Cons:** nondeterministic and costs as much again as the eval. A judge would need its own eval.
- **Why not chosen:** the DoD properties (handoff, citations, facts, injections) are checkable
  deterministically. Tone review stays with the Creative Director.

## Consequences

### Positive

- The team and clients can use Brand Brain through a documented, tested API: a role × route
  matrix covering all 108 combinations, and end-to-end tests against PostgreSQL with RLS.
- Erasure is a product feature with an audit trail, not a manual engineer operation.
- The customer-facing agent has a regression gate before anything ships.

### Negative

- Erasure does not cascade to derived profiles automatically; that is a human step.
- The deterministic grader can miss a paraphrased banned claim. The claims checker and human
  review remain the safety net for published copy.

## How it is enforced

- The route matrix test fails if a route's permission or a role's grant changes without the test.
- `onRoute` refuses to start the API if any route lacks an access policy.
- Isolation tests prove erasure cannot reach another tenant, and that brands and profiles cannot
  be deleted by the application role.
- The `LLM evals` CI job blocks merges when a suite misses its threshold.

## Revisit triggers

- A client asks to erase a brand entirely (offboarding use case).
- The Conversation Engine starts answering customers directly: add production sampling of
  answers to the eval loop.
- The answer eval stops being stable at 100% on the strict tags.
