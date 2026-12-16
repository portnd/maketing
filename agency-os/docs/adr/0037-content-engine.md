# 0037. Content Engine v1: content items with a review gate, a deterministic guardrail check and no auto-posting

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Extended by:** ADR [0053](0053-media-library-production-and-auto-posting.md) (files on an item;
  posting approved items, the publishing trigger below)
- **Related:** ACTION_PLAN §3.3, §4.4, §6 W8–W9, §8.5; ENGINEERING_STANDARDS §2, §4, §5, §5.1, §6;
  ADR [0024](0024-brand-brain-http-api-authorization-and-erasure.md),
  [0029](0029-mcp-connector-read-only-over-the-api.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0031](0031-onboarding-data-readiness.md).

## Context

Client #1 (sound healing) needs a steady flow of posts for Instagram, TikTok, Facebook, LINE,
Google Business Profile and, for companies, LinkedIn and the website (§3.1, §8.5). Content is
autonomy **L1** (§4.4): AI drafts, a person approves everything before it goes out. Wellness copy
must never claim to cure or treat, replace medical care or guarantee results (§3.3); a missed
claim can cost the client a fine or an ad account.

Since ADR 0030 the drafting happens in Claude chat over the MCP server; Agency OS stores the
work, enforces the rules and lets people approve. There is no server-side model call to check
claims at submit time. We do not yet have page or account access to post for the client, and
footage processing (clipping, subtitles) is out of scope for v1.

## Decision

### 1. A module, `modules/content`, and a schema, `content` (migration 0022)

- **`content.items`**: per brand; format (`carousel`, `reel_script`, `caption`, `story`,
  `blog_post`, `linkedin_post`, `gbp_post`), channel (`instagram`, `facebook`, `tiktok`,
  `linkedin`, `google_business`, `website`, `line`), audience (`b2c`/`b2b`), language (`th`/`en`),
  title, Markdown body, hashtags (without `#`, unique ignoring case, at most 30), media notes and
  https media links, planned publish time, live URL and publish time, the last guardrail check,
  the current review and the reviewer's decision.
- **Format fits channel** (a GBP post only on Google, a blog post only on the website) and **body
  caps per format** from the platforms' own limits (caption 2,200, story 1,000, GBP 1,500,
  LinkedIn 3,000, carousel and reel script 5,000, blog 50,000 characters) are checked in the
  domain and again as CHECK constraints.
- **`content.item_metrics`**: one row per published item: reach, engagements, link clicks and
  attributed bookings as whole numbers (bigint, 0–1,000,000,000), recorded by a person or the
  chat; a summary per format and channel over a Bangkok date range.
- FORCE RLS on both tables with `tenant_id`; composite foreign keys to the brand and the item;
  no DELETE grant (items are archived). Lifecycle invariants are constraints, e.g. approved,
  scheduled and published items carry an `approved` decision and their approval request, in
  review means an open approval and a stored guardrail check, changes requested means a comment.

### 2. The lifecycle is a pure state machine

`idea → draft → in_review → approved | changes_requested → scheduled → published → archived`, as a
table of actions (`start_draft`, `submit`, `approve`, `request_changes`, `schedule`,
`unschedule`, `publish`, `archive`, `revise`) in `domain/content-item.ts`, with property tests:
any command sequence follows the table and keeps every invariant, every status is reachable and
only `archived` is a dead end.

- Words change only in `idea`, `draft` and `changes_requested`; an edit drops the stale check.
- `revise` takes approved or scheduled words back to `draft`, dropping the approval: approved
  words never change without a new review.
- `archive` is refused from `in_review`, so no review request is left open.
- `schedule` needs a future time; `publish` an https live URL and a time not in the future.
  **Nothing posts automatically**: publishing is marked by hand with the live URL.

### 3. The guardrail check is deterministic and runs on the server

Before an item enters review the server checks its title, body, hashtags and media notes against
the **approved** Brand Profile's `guardrails.prohibitedClaims` and `voice.avoidTerms` (read
through a `BrandSource` port that the API's composition root implements with Brand Brain's public
service, never its tables) and records findings (kind, term as listed, field, hashtag index,
UTF-16 offsets) plus `requiredDisclaimers` the title and body lack (warnings).

- **Normalisation** (`normalizeForMatching`): NFKD with Latin accents dropped, lower case,
  zero-width characters and controls removed, punctuation and whitespace to one space, spaces
  between Thai characters dropped (Thai writes phrases without spaces), SARA AM typed as
  NIKHAHIT + SARA AA (with or without a tone mark between) and SARA AE typed as two SARA E
  unified. Every normalised character maps back to its span in the original, so the reviewer
  sees the exact words. Idempotent (property-tested).
- **Matching:** Thai terms match anywhere (no word boundaries in Thai); Latin terms match whole
  words plus a plural or past suffix (`cure`, `cures`, `cured`, never `secure`). Hashtags are also
  matched against the term without spaces (`#curesinsomnia`). Words inside a required disclaimer
  are not findings ("ไม่ใช่การรักษาทางการแพทย์" contains "รักษา"). At most 100 findings are kept.
- **Findings never block submission**: the reviewer sees them highlighted in the text. Without an
  approved profile there is nothing to check against, so submission is refused (409).
- It is a **safety net**, not a claims checker: it finds only the literal phrases the profile
  lists. The chat's own claims reasoning (the `write_post` rules) and the human review remain the
  controls. Brand Brain's LLM claims checker is not called (ADR 0030: no server-side model calls).

### 4. Review through `modules/approvals`, atomically

- Submitting opens a `content.review` approval request (subject `content_item`, payload of ids,
  labels and counts) **in the item's own transaction**, through the approvals service bound to
  that transaction with `createScopedApprovalsUnitOfWork` (the mechanism ADR 0036 added for the
  pipeline). Content chooses the request's id before the item points at it, so the service's
  `request` accepts an optional caller-chosen `id`. The item enters review exactly when its
  request opens and leaves it exactly when the request is decided. The same `approval.requested` / `approval.decided` events and audit records are written,
  so the existing approval-gate workflow starts and ends as for any approval.
- Approve and request changes (comment required, at most 2,000 characters) are content routes
  that decide the approval with the item (naming the kind, as the pipeline does). The generic
  approvals decision refuses `content.review` (it joins the pipeline kinds in
  `moduleDecidedKinds`, 409 `decided_in_module`), so the two can never disagree; the Console's
  approvals queue links to the item instead.
- Every transition is audited with ids and statuses only (never the words or the comment);
  outbox events `content.submitted`, `content.approved` and `content.published` carry ids only.

### 5. Permissions

- `content.read`: every role (as `brand.read`).
- `content.write`: authors of brand material (as `brand.write`): `agency_owner`, `strategist`,
  `creative`, `client_admin`. Drafting, submitting, scheduling, marking published, results.
- `content.approve`: the same people who approve the Brand Profile (`brand.profile.approve`):
  `agency_owner`, `creative`, `client_admin`, `client_approver`.

### 6. Surfaces

- **API** under `/v1/tenants/:t/brands/:b/content/...`: items (list, create, get, patch),
  `guardrail-check`, one route per transition, `calendar?period=week|month&date=` in Bangkok time
  (weeks run Monday to Sunday; Asia/Bangkok is UTC+7 all year, so no time-zone database), `PUT
items/:id/metrics` and `metrics/summary?from&to`. An authorization test covers every role ×
  route.
- **Console** (Thai): brand → "คอนเทนต์": a board by status, the calendar (week and month), the
  item page with findings marked in the text and the missing disclaimers, review actions, the
  editor, schedule, publish and results forms, and an archive.
- **MCP**: `list_content`, `get_content_item`, `create_content_draft`, `update_content_draft`
  (refused before any write unless the item is `idea`, `draft` or `changes_requested`),
  `submit_content_for_review`, `get_content_calendar`, `record_content_metrics`,
  `get_content_results`, and the prompts `content_plan_week` and `write_post`. Approving and
  marking published stay in the Console. The tools take their limits from the module's
  dependency-free `@agency-os/content/contract` subpath.

## Alternatives considered

### Call the LLM claims checker on submit

- **Pros:** catches paraphrased medical claims the profile does not list.
- **Cons:** a server-side model call (cost, latency, a key in production) that ADR 0030 removed;
  non-deterministic results on the record.
- **Why not chosen:** the chat reasons about claims while drafting; the server keeps a
  deterministic, explainable net and the human review. Revisit below.

### Open the approval request after the item's transaction

- **Pros:** no changes to the approvals module.
- **Cons:** a crash between the two leaves an item in review with no request, or a request for
  an item that never moved; deciding in the generic queue would leave the item behind.
- **Why not chosen:** state and gate must change together (ENGINEERING_STANDARDS §5: audit and
  outbox in the same transaction).

### Store each metrics reading as history

- **Pros:** trends per item.
- **Cons:** a person types these numbers; history from typing is noisy and not yet needed.
- **Why not chosen:** v1 keeps the latest totals; connectors will bring daily series later.

## Consequences

### Positive

- Every published item has an approval by a person with `content.approve`, in the database.
- Prohibited words are shown to the reviewer exactly where they are, in Thai and English.
- The chat can plan, draft, fix findings and submit without any server-side model cost.

### Negative

- Literal matching misses paraphrases and flags harmless uses (e.g. "รักษาสมดุล" for an avoided
  "รักษา"); reviewers must still read for meaning.
- The approvals module now exposes transactional functions that another module's unit of work
  calls; their contract is part of its public API.
- No separation of duties yet: the person who submits can also approve.
- No automatic posting and no automatic results: both are typed by people for now.

## How it is enforced

- Domain unit and property tests (`modules/content/src/domain`), store tests against PostgreSQL
  17 with RLS and every CHECK (`modules/content/test`), the tenant-isolation suite
  (`platform/db/test/tenant-isolation.test.ts`), the route authorization matrix
  (`apps/api/test/content-routes.test.ts`) and an end-to-end run through the real schema
  (`apps/api/test/postgres-e2e.test.ts`).
- dependency-cruiser: content reaches Brand Brain only through the API composition root, and
  other packages reach content only through its index or its contract subpath.
- Squawk on migration 0022; codegen and OpenAPI drift checks in `pnpm verify`.

## Revisit triggers

- Reviewers report a guardrail miss or a false-alarm rate that slows review: add phrase variants
  to the profile, or bring back a model check as an asynchronous Temporal job.
- Page or account access is granted for a platform: add publishing as an approved, audited
  Temporal job behind the same approval (a new ADR).
- Two people are available per client: require the approver to differ from the submitter.
- Results connectors land (Meta insights, TikTok, GBP): replace typed metrics with synced ones.
