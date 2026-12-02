# 0038. Feedback Loop, first cycle: unanswered questions grouped weekly into gaps, drafted documents approved into Brand Brain

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §4.4, §8.1, §8.12, Sprint 7 item 7; ENGINEERING_STANDARDS §2, §4, §5,
  §5.1, §6; ADR [0024](0024-brand-brain-http-api-authorization-and-erasure.md),
  [0025](0025-ai-profile-extraction-jobs-and-testimonial-redaction.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0036](0036-b2b-pipeline.md), [0037](0037-content-engine.md).

## Context

ACTION_PLAN §8.12 names the Feedback Loop's first cycle: questions the agent could not answer →
grouped every week → the list of topics the brand's documents lack → AI drafts the missing
document → a person approves → it enters Brand Brain. Its DoD: grouping every week, drafts that
cite their source questions, and **nothing enters Brand Brain without approval**.

Since ADR 0030 all AI work happens in Claude chat over the MCP server; Agency OS stores data,
enforces rules and lets people approve, with no server-side model calls. So the server cannot
"cluster with an LLM": grouping must be deterministic, and naming and merging gaps is the chat's
(or a person's) job.

Questions come from customers. The founder has paused PDPA-specific feature work (retention jobs,
consent records), but the data minimisation we already apply at Brand Brain ingest (ADR 0025)
must still hold: only de-identified question text is stored.

## Decision

### 1. A module, `modules/feedback`, and a schema, `feedback` (migration 0023)

- **`feedback.questions`**: one unanswered question per row: brand, channel (`claude_chat`, `line`,
  `web`, `console`, `other`), the text (one line, at most 1,000 characters), an optional one-line
  context (at most 500), when it was asked (at most 90 days back, never in the future beyond a
  5-minute clock skew), who recorded it, and the gap topic it was assigned to, if any.
- **De-identified before storage**: the text and context go through Brand Brain's ingestion
  redaction (`redactPersonalData`: emails, Thai phone, national ID and card numbers, LINE IDs),
  exported with `normalizeText` from Brand Brain's dependency-free contract subpath. The number of
  removed items is stored, never the items. A placeholder can be longer than what it replaced, so
  the redacted text is capped again (a cut placeholder still leaks nothing). Names are not
  redacted (Thai has no reliable rule for them, ADR 0025): the MCP tool and prompts tell the chat
  to log the question only, never who asked.
- **`feedback.gap_topics`**: a named gap (unique per brand ignoring case) moving
  `open → drafting → in_review → resolved | dismissed` (dismissed may be reopened; resolved is
  final and records the Brand Brain document that closed it).
- **`feedback.gap_documents`**: a draft for a topic: title, kind (Brand Brain's
  `DOCUMENT_KINDS` without `testimonial`, which a draft could only invent), Markdown body (at most
  20,000 characters), the review and decision, and the Brand Brain document it became, moving
  `draft → in_review → changes_requested ↔ in_review → approved`, or `discarded`. At most one live
  draft per topic (partial unique index).
- **`feedback.gap_document_sources`**: the questions a draft cites, as real foreign keys.
- FORCE RLS with `tenant_id` on all four; composite foreign keys pin a question's topic and a
  draft's topic to the same brand; CHECKs carry every invariant (in review means an open
  approval; approved means a person's `approved` decision and a Brand Brain document; resolved
  means a document). No DELETE on questions, topics or drafts (dismissed and discarded instead);
  the Brand Brain document ids carry no foreign key so a PDPA erasure is never blocked.

### 2. Weekly grouping is deterministic

- Weeks run Monday to Sunday in Bangkok time (UTC+7 all year, no time-zone database).
- **Normalisation** (`normalizeQuestion`): Brand Brain's `normalizeText`, lower case, redaction
  placeholders, punctuation and symbols removed, a few spelling variants folded (เท่าไร →
  เท่าไหร่, ยังไง → อย่างไร), words from `Intl.Segmenter('th')` without politeness particles and
  yes/no markers (ครับ, ค่ะ, ไหม, มั้ย…).
- **Similarity**: Jaccard over word features plus character trigrams of the space-free text
  (robust to Thai segmentation differences); threshold 0.6, tuned on Thai and English examples
  kept as tests. Pairs whose set sizes alone cannot reach it are skipped.
- **Groups** are the connected components (single linkage) over distinct normalised forms, built
  with union-find in sorted order: they depend only on the set of questions. Each group carries a
  stable key (its smallest question id), the most asked wording as its label, up to three example
  wordings, its question ids, the topics some of them already belong to and how many are
  unassigned. Property tests (fast-check): deterministic, order-independent, every question in
  exactly one group, identical wordings together.
- At most 500 questions are grouped per week (`truncated` says when there were more), which keeps
  the pairwise comparison well inside the read budget.

### 3. People and the chat name the gaps

A group is assigned to a topic by its question ids: an existing topic, or a new one named in the
same call. Questions already in another topic move, which is how groups and topics are merged.
Resolved and dismissed topics take no questions. The server never names or merges by itself.

### 4. Review through `modules/approvals`; Brand Brain written atomically on approval

- Submitting a draft opens a `feedback.gap_document` approval request in the draft's own
  transaction, through `createScopedApprovalsUnitOfWork` (as ADR 0036/0037); the topic moves to
  `in_review` with it. The generic decision route refuses the kind (`moduleDecidedKinds`,
  409 `decided_in_module`); the Console's approvals queue links to the draft page.
- **Approving** decides the approval, adds the document to Brand Brain **through Brand Brain's
  public service**, marks the draft approved with the new document's id and resolves the topic,
  **in one transaction**. The binding is a port (`KnowledgeBase`) the API's composition root
  implements with `createBrandBrainService` over a new `createScopedBrandBrainUnitOfWork(trx, …)`
  (mirroring approvals'), so Brand Brain applies its own validation, deduplication, audit
  (`brand_document.added`) and outbox event (which the worker embeds) without any cross-module
  table write. If any step fails, nothing happens: every refusal inside the unit of work rolls it
  back, so an approval is never decided without its document, and a document never enters Brand
  Brain without its approval.
- Request changes needs a comment (at most 2,000); the topic goes back to `drafting`. Discarding a
  draft returns the topic to `open`.
- Every step is audited with ids, statuses and counts only (never question text, document words or
  comments); outbox events `feedback.question_recorded`, `feedback.gap_document_submitted` and
  `feedback.gap_document_approved` carry ids only.

### 5. Permissions

- `feedback.read`: every role (questions are de-identified).
- `feedback.write`: records questions, names and merges topics, drafts and submits:
  `agency_owner`, `strategist`, `creative`, `client_admin` (the authors, as `brand.write`) and
  `ops`, who answer customers on LINE and at the booking desk and so hear what is missing.
- `feedback.approve` (new, rather than `brand.write`): `brand.write` is the authors' permission,
  while this is a sign-off on facts and claims the agent will repeat to customers. It mirrors
  `brand.profile.approve` and `content.approve`: `agency_owner`, `creative`, `client_admin`,
  `client_approver`.

### 6. Surfaces

- **API** under `/v1/tenants/:t/brands/:b/feedback/...`: `questions` (record),
  `questions/weekly?week=`, `topics` (list, create with questions, get, patch, assign questions,
  dismiss, reopen), `documents` (list, create, get with sources, patch, submit, discard, approve,
  request-changes). An authorization test covers every role × route; an end-to-end test runs the
  cycle through the real schema, including the generic route's refusal.
- **Console** (Thai): brand → "ช่องว่างความรู้": the week's groups with counts and examples and a
  form to name a fully unassigned group as a topic, week navigation, the topic board by status
  (dismiss/reopen), the drafts list and a review page (the draft as plain text, never rendered as
  HTML, its source questions, approve into Brand Brain or ask for changes).
- **MCP**: `record_unanswered_question`, `list_knowledge_gaps`, `assign_gap_topic` (by id, or by
  name: reuse or create), `draft_gap_document` (create, or revise with `draftId`, refused before
  any write unless editable and of the same topic) and `submit_gap_document`; prompts
  `review_knowledge_gaps` and `draft_missing_document` (facts only from the brand's documents,
  approved profile or own website, never invented prices or claims, `prohibitedClaims` and
  `requiredDisclaimers` respected, `[ต้องยืนยัน: …]` for what is missing, source questions
  cited). `draft_brand_profile`, `onboard_brand` and the `search_brand_documents` /
  `read_brand_document` tool descriptions now tell the chat to record a question whenever Brand
  Brain lacks the answer. No tool approves.

## Alternatives considered

### Cluster with a model or embeddings on the server

- **Pros:** groups paraphrases ("ที่จอดรถ" and "จอดรถได้ไหม") that token overlap keeps apart.
- **Cons:** a server-side model or embedding call per week (ADR 0030 removed them), results that
  change between runs, and question text sent to another processor just to group it.
- **Why not chosen:** near-identical grouping is deterministic and explainable; the chat merges
  paraphrases into one topic during the weekly review. Revisit below.

### Add the approved document to Brand Brain after the approval's transaction

- **Pros:** no new public function in Brand Brain.
- **Cons:** a crash between the two leaves an approved draft that never reached Brand Brain, or
  (if ordered the other way) knowledge in Brand Brain that nobody approved, breaking the DoD.
- **Why not chosen:** state, gate and knowledge must change together; the scoped unit of work
  keeps Brand Brain's rules in Brand Brain.

### Gate approval with `brand.write`

- **Pros:** no new permission; `brand.write` holders can already add documents directly.
- **Cons:** it would let the person who drafted (or asked the chat to draft) also be the only
  sign-off, and `client_approver`, who signs off the profile, could not approve.
- **Why not chosen:** the same reasoning as `brand.profile.approve` and `content.approve`.

## Consequences

### Positive

- The agent's gaps become a weekly, evidence-backed list instead of guesses in chat.
- Every document added this way has a person's approval and its source questions in the database.
- No server-side model cost; the grouping is reproducible and testable.

### Negative

- Token overlap misses paraphrases and can join short questions that differ by one word above the
  threshold; the chat and people correct both by assigning.
- Names in question text are not removed by rule; the instructions rely on the chat logging the
  question only.
- Brand Brain now exposes a scoped unit of work that another module's transaction runs; its
  contract is part of Brand Brain's public API.
- No separation of duties yet: whoever drafts with `feedback.write` and holds `feedback.approve`
  can approve their own draft.
- Questions are kept until the paused PDPA retention work sets a period (see the data catalog).

## How it is enforced

- Domain unit and property tests and Stryker on `modules/feedback/src/domain`; store tests against
  PostgreSQL 17 with RLS, every CHECK, the atomic rollback when Brand Brain refuses, and the
  generic approvals refusal (`modules/feedback/test`); Brand Brain's scoped unit-of-work tests;
  the tenant-isolation suite; the route authorization matrix and the end-to-end run in
  `apps/api`; Console and MCP tests.
- dependency-cruiser: feedback reaches Brand Brain only through its contract subpath (pure text
  rules) and the composition root's `KnowledgeBase` binding; other packages reach feedback only
  through its index or `@agency-os/feedback/contract`.
- Squawk on migration 0023; codegen and OpenAPI drift checks in `pnpm verify`.

## Revisit triggers

- The weekly review keeps merging the same paraphrases by hand: add an asynchronous embedding
  similarity step as a Temporal job (with the data catalog's cross-border review).
- LINE OA and the web chat record questions themselves (Conversation Engine, Sprint 8): record
  them through the same API with channel `line` / `web` and an agent actor.
- PDPA work resumes: set the questions' retention and an erasure path.
- Two people are available per client: require the approver to differ from the submitter.
