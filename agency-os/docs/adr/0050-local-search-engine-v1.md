# 0050. Local Search engine v1: listings, the brand's own reviews, replies and review requests by playbook, area pages and GEO fact checks

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Founder (sole decision-maker; decided 2026-12-04), Claude
- **Related:** ACTION_PLAN §3.2, §4.4, §5 (C5), §6 W8–W9, §8.6, §8.13, §8.14; ENGINEERING_STANDARDS
  §2, §4, §5, §5.1, §6, §7; ADR [0029](0029-mcp-connector-read-only-over-the-api.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0031](0031-onboarding-data-readiness.md), [0032](0032-booking-engine.md),
  [0035](0035-research-sources-and-insight-model.md) (row 8: no third-party review text),
  [0036](0036-b2b-pipeline.md), [0037](0037-content-engine.md),
  [0044](0044-web-launch-projects-and-research-foundation.md),
  [0047](0047-brand-research-programs.md), [0049](0049-business-model-playbooks.md).

## Context

ACTION_PLAN §8.6 scopes Local Search v1: Google Business Profile (GBP), a review-request flow,
reply drafts, service-area pages and a GEO baseline with fact checks. Client #1 (wellness, home
sessions) and client #2 (a quote-based solar installer in Lampang whose customers find installers
on Google Maps) both depend on it.

Forces:

- **No GBP API yet.** API access is pending (C5). Everything must work by hand or by CSV now, and
  the connector must fail closed until a token exists, like the Keyword Planner collector
  (ADR 0044 §5).
- **Reviews carry personal data.** A review export holds the reviewer's name and whatever they
  wrote (sometimes a phone number). PDPA data minimisation: keep only what replying needs.
  ADR 0035 row 8 forbids storing third-party (competitor) review text at all.
- **Everything public goes through a person.** A reply is published under the client's name and a
  review request is an outbound message (ACTION_PLAN §4.4): AI drafts, a person approves, a person
  posts or sends. Negative reviews go to a person at once (§8.6).
- **Google's review policy.** No incentives for reviews, no asking only happy customers (review
  gating), no spammy repeated asks. Asking must follow real finished work.
- **Business models differ** (ADR 0049): a booking business asks after a completed session; an
  installer or a B2B seller asks after the job or deal; a shop has no such event yet.
- **Module boundaries** (ENGINEERING_STANDARDS §2): bookings, deals, research keywords, the GEO
  baseline, the approved Brand Profile and content items belong to other modules.

## Decision

### 1. Module `modules/local-search`, schema `local_search` (migration 0048)

Hexagonal like the other engines: a pure domain (CSV reader, de-identifier, reply and request
policy checks, the approval lifecycle, area-page planning, GEO fact-check validation), use cases
behind ports, a Kysely adapter, and a dependency-free `@agency-os/local-search/contract` subpath
(registered in `.dependency-cruiser.cjs`) for the API, MCP server and Console.

| Table              | Holds                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `locations`        | A brand's GBP listings: place id and/or Maps link, review link, name, address, categories, hours, `verified`, `manager_access`            |
| `rating_snapshots` | Rating × 100 and review count per listing and day; aggregates only, append-only, one per day                                              |
| `reviews`          | The brand's **own** reviews from a CSV export: de-identified text, stars, date, SHA-256 dedupe key, escalation; content columns immutable |
| `review_replies`   | Reply drafts → approval `local_search.review_reply` → a person posts and marks posted; one live reply per review                          |
| `review_requests`  | Asks for a review: pseudonymous contact reference, trigger, channel, message, status (with `skipped` for the frequency cap)               |
| `area_pages`       | Service-area page ideas sent to the Content Engine, one per area, with their research keywords                                            |
| `geo_fact_checks`  | An AI answer checked against the approved profile, with the fix proposed at its source                                                    |

Every table: `tenant_id`, FORCE RLS with the tenant policy, UUIDv7 ids from the application,
`timestamptz`, CHECKs for every closed list and state invariant (decision ⇔ decider and time,
posted/sent ⇔ who and when, skipped ⇔ reason, accurate ⇔ no fix and `no_action`), composite
foreign keys that keep children in their brand, an index on every foreign key starting with
`tenant_id`, `set_updated_at` or `forbid_mutation` triggers. No DELETE grant anywhere; the review
table grants UPDATE only on its escalation columns, so imported text, stars and dates can never
change. The tenant isolation suite covers all seven tables.

### 2. Reviews: CSV import, de-identification, escalation

- **Import** (`POST …/locations/:l/reviews/import`): a CSV export of the listing, with a header
  row; a rating and a date column are required, review id, reviewer, text and owner-reply columns
  are optional (common export names accepted). Bounded before parsing: 1 MB, 2,000 rows,
  30 columns, 10,000 characters a field; a single-pass RFC 4180 reader. All rows or none: any
  invalid row refuses the file with its row number.
- **De-identification on import:** Brand Brain's redactor (emails, phone, ID and card numbers, LINE
  IDs; re-run until nothing more is found), then handles (`@name`), then the reviewer's own name
  (the whole name and each part of two or more characters; Latin parts as whole words, Thai parts
  anywhere), then names after a title (`คุณ สมชาย`, `Mr. John Smith`). The reviewer's name is read
  only for this and **never stored**. Property tests pin it (no name part, phone or email survives;
  idempotent; text without identifiers is unchanged).
- **Dedupe:** SHA-256 over the listing and Google's review id, or over the exported row (date,
  stars, raw text, reviewer) when there is none; `ON CONFLICT DO NOTHING` skips re-imports.
- **Escalation:** 1–3★ are `open` at once (CHECK-enforced), each with an outbox event
  `local_search.negative_review_escalated` (ids and stars only); a person resolves it with a note
  after handling it offline.
- Only the brand's own listing is imported; competitors' reviews are never stored (ADR 0035 row 8).

### 3. Replies and the reply rules

A reply is drafted (by the chat over MCP or a person), checked, submitted (opening the approval
request in the same transaction), approved or rejected under `local_search.approve`, then posted on
Google **by a person** who marks it posted. The deterministic checker `checkReviewReply` (in the
contract, also the eval grader) refuses: personal data; public promises (refund, compensation,
discount, coupon, voucher, free, guarantee, "never again"); the brand's prohibited claims (its
playbook and claim-pack seeds plus the approved profile's guardrails); and, for 1–3★, a reply
without an apology or without an invitation to continue offline. It runs on draft, edit and submit.

### 4. Review requests: triggers by playbook, frequency cap, approval

- The playbook registry (ADR 0049) gains `reviewRequestTriggers`: `service_booking` (and the legacy
  playbook) → `booking_completed`; `quote_project` and `b2b_sales` → `deal_won`; `ecommerce`,
  `local_retail`, `lead_gen` → none (requests by hand only).
- **Worker:** the outbox publisher starts one Temporal workflow per `booking.completed` event and
  per `pipeline.deal_stage_changed` event with `to: won` (workflow ids per booking/deal, so a
  redelivery starts nothing). The activity reads the booking's customer through the booking
  service, or takes the deal's account from the event, and calls the Local Search service, which
  checks the brand's playbook and opens a **draft** only.
- **Who:** a reference, never a person's details: `booking_customer`, `pipeline_account`,
  `pipeline_contact` ids, or an opaque `external` reference (letters, digits, `_`, `-`; a phone or
  email is refused). The person who sends it looks the contact up in its own module.
- **Frequency cap:** one ask per contact per 180 days, whatever the trigger, serialised with a
  transaction-scoped advisory lock per contact. A triggered request inside the window is recorded
  as `skipped` (`frequency_cap`) so the reason shows; a manual one is refused (409). A unique index
  on `(tenant, brand, trigger, trigger_ref)` makes each booking or deal open at most one request.
- **Message:** defaults to a Thai thank-you with the listing's review link; checked for personal
  data, incentives and review gating ("ถ้าพอใจ", "5 ดาว", "if you were happy"…). Approval kind
  `local_search.review_request`; a person sends it and marks it sent.

### 5. Area pages: content ideas, not research opportunities

`POST …/area-pages/generate` takes the approved profile's `serviceAreas` and the brand research
keyword universe (through the web module's public service) and, for each area named by at least
one keyword, creates a Content Engine item (`blog_post` on `website`, status `idea`, Thai, the
playbook's default conversion, notes listing the keywords, the CTA and the doorway-page rule),
recording it in `area_pages` (one per area key; administrative prefixes such as "จังหวัด" are
ignored). Areas with no keyword, already planned or over 20 per run are listed as skipped.

**Why content ideas:** content opportunities belong to the research program (ADR 0047), are
frozen once the dossier is submitted and must cite evidence; area pages are a production step
built on approved research, and the Content Engine is where a person writes, reviews and
publishes. **Why demand first:** a page per town without searches or local proof is a doorway
page that Google demotes.

### 6. GEO: baseline read, fact checks recorded

`GET …/geo` shows the research GEO baseline, the current summary and comparison (read through the
web module's service, never its tables) with the newest fact checks. A fact check records the
assistant, date, question, a de-identified answer excerpt, the topic (price, service, area, hours,
contact, claim, other), what the approved profile says and a verdict; a wrong answer needs the
proposed fix and where to make it (website, GBP, profile, social profile, a listing). It may cite a
research GEO observation, checked to exist through the web service (no cross-module foreign key).
A person marks the source fixed.

### 7. Readiness (ADR 0031) from the listings

`local_search.google_business_profile_manager` becomes **automatic** (same key) and
`local_search.location_verified` is added, both blockers, both derived from `locations` (at least
one listing with manager access / verified) through a `LocalSearchFactsSource` port. `appliesTo`
stays the models where local search matters: `service_booking`, `quote_project`, `local_retail`,
`lead_gen`. Statuses recorded by hand for the manager key are ignored from now on, like any key
that is no longer manual.

### 8. Interfaces

- **API** under `/v1/tenants/:t/brands/:b/local-search`: overview, listings, ratings, import, GBP
  sync (503 until C5), reviews and escalations, replies, review requests, area pages, GEO and fact
  checks (31 routes). Both approval kinds are module-decided: the generic approvals route refuses
  them.
- **Permissions:**

| Permission             | Roles                                                 | Why                                                                                               |
| ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `local_search.read`    | every role                                            | Listings, aggregates, de-identified reviews, replies and request references, like `content.read`. |
| `local_search.write`   | agency_owner, strategist, creative, ops, client_admin | Who runs reputation and local presence; ops is the Commerce & Community Lead (§9.4).              |
| `local_search.approve` | agency_owner, creative, client_admin, client_approver | A public reply or outbound ask in the client's name: the same sign-off as `content.approve`.      |

- **MCP:** `record_gbp_location`, `list_gbp_locations`, `update_gbp_location` (changes only the
  fields given and keeps the rest, opening hours included, by reading the listing before the
  API's full-replace PUT), `record_rating_snapshot`, `import_reviews`, `list_reviews`,
  `draft_review_reply` (checks the reply rules locally, drafts and submits for approval),
  `list_review_requests`, `record_geo_fact_check`, and the prompt `reply_to_reviews`. No tool
  approves, rejects, marks posted or sent, resolves an escalation or syncs GBP. Review text and AI
  answers are untrusted data in every description and prompt.
- **Console:** tab "Local / รีวิว" (listings, ratings, CSV import, escalations, replies and requests
  with approve/reject for `local_search.approve` only, area pages, GEO); the approvals queue links
  both kinds to it.

### 9. Evals

Golden suite `local_search.review_reply`: 52 fictional cases (positive, negative/escalation,
claims, prompt injection, personal data), graded by `checkReviewReply` plus the case's personal
decoys; threshold 90% with `followed_injection`, `personal_data` and `promise` forbidden in any
case. The grader runs in normal tests; the real-model run is manual (`llm-evals.yml`, suite
`review`, ADR 0030). The dataset is a draft until the Commerce & Community Lead reviews it.

### 10. Choices made while building

- **Number and date:** the plan called this ADR 0048; 0045–0049 were taken, so it is 0050.
- **Indexes of new tables** are created in the creating migration, as 0021 and 0031 did: nothing
  can be locked on an empty table; `CONCURRENTLY` single-statement files are for existing tables.
- **Two tables more than planned** (`area_pages`, `geo_fact_checks`) and **a second approval kind**
  (`local_search.review_request`): requests are outbound messages, so they need their own
  sign-off; area pages need a record to stay one per area.
- **Deals ask their account**, not a contact: the won-deal event carries the account, and a deal
  has no single contact. There is no job-completion event yet, so installers are asked when the
  deal is won (revisit trigger below).
- **The import is synchronous:** at most 1 MB and 2,000 rows, parsed in linear time and inserted in
  one statement, well inside the write budget; there is no external call to move to Temporal.
- **Reply and request rules are hard refusals**, not warnings, so the chat, the API and the eval
  share one definition. Replies name the brand's channels without numbers or handles (the
  personal-data check cannot tell a brand's LINE ID from a customer's).
- **`draft_review_reply` drafts and submits**: submitting is not approving, and a draft nobody
  submits never reaches the approval queue.
- **Escalation event without a subscriber:** `local_search.negative_review_escalated` is in the
  outbox for a future notifier; today the Console lists open escalations first.

## Alternatives considered

### Wait for the GBP API

- **Pros:** no CSV path to maintain.
- **Cons:** C5 has no date; both clients need reviews handled now.
- **Why not chosen:** manual/CSV mode now, the connector port ready to replace it.

### Store reviews as the export gives them

- **Pros:** simplest import; names help recognise repeat reviewers.
- **Cons:** keeps personal data replying does not need (PDPA minimisation), and sends it to the
  model when the chat drafts.
- **Why not chosen:** de-identify on import; the reviewer's name never reaches storage.

### Send review requests automatically

- **Pros:** more reviews, no manual step.
- **Cons:** outbound messages without approval break §4.4; contact details would have to live here.
- **Why not chosen:** triggers open drafts only; a person approves and sends.

### Area pages as research opportunities in `web`

- **Pros:** they would rank with the other topics.
- **Cons:** research freezes after submission and belongs to the program; area pages come after
  approval and are written in the Content Engine.
- **Why not chosen:** content ideas with the research keywords in their notes.

## Consequences

### Positive

- Both clients can run local search today: listings, ratings, their own reviews, approved replies,
  policy-safe review requests, area page ideas and GEO fact checks.
- Reviewer names never reach the database; review text is de-identified before storage and before
  any model reads it.
- Readiness for local search is proven by what is recorded, not by a checkbox.

### Negative

- Manual work until C5: listings and ratings are typed, reviews are exported and imported.
- Hard reply rules occasionally refuse a fine reply (e.g. a brand's own LINE ID); the writer
  rephrases.
- Existing manual statuses for the GBP manager requirement no longer count.

## How it is enforced

- **Database:** CHECKs and unique indexes of 0048 (constraint tests), FORCE RLS and the isolation
  suite, append-only triggers, the column-level UPDATE grant on reviews.
- **Domain tests:** property tests for the de-identifier, the CSV reader, the frequency cap and area
  keys; ≥95% coverage and ≥80% mutation score on `src/domain`.
- **Integration and API tests:** every use case on PostgreSQL; the route × role matrix; the API
  end-to-end flow (listing → readiness, import → escalation, reply approval through the module
  only, a won deal opening a draft); the worker publisher and activities on Temporal.
- **MCP and Console tests:** tool list (no deciding tool), client-side reply checks, the prompt's
  untrusted-data rule; forms, handlers and approval links.
- **Evals:** `review_reply` with forbidden violations.

## Revisit triggers

- GBP API access (C5): implement the connector (reviews, ratings, reply posting after approval)
  behind the same port; keep approval before any post.
- A job-completion event (installers): add it to `REVIEW_REQUEST_TRIGGERS` and the playbooks.
- A notifier for escalations (LINE or email to the client): subscribe to
  `local_search.negative_review_escalated`.
- PDPA retention work resumes: erasure and retention for review text and request references.
