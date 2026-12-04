# 0045. Keyword Planner volumes from a person's own export, approved in the Console

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Founder (sole decision-maker; decision of 2026-12-03 to accept Planner volumes
  they export themselves), Claude
- **Related:** ACTION_PLAN §8.15.4, §8.15.10, C5; ENGINEERING_STANDARDS §2, §4, §4.1, §5, §6;
  ADR [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0035](0035-research-sources-and-insight-model.md) (amended: Keyword Planner also allows
  `manual`, through an approved export only),
  [0044](0044-web-launch-projects-and-research-foundation.md) (amended: where a keyword's
  Planner volume comes from).

## Context

The Research Dossier's `opportunities_ranked` check needs at least 20 active opportunities that
score above zero. An opportunity's score multiplies four factors, and demand is one of them
(ADR 0044 §4). Demand comes from:

- a keyword's search volume: the Keyword Planner collector, or a `chat_recorded` range that a
  public page showed, cited to that evidence; or
- the brand's own Search Console impressions.

Client #1 (a sound healing teacher, Facebook only) has no website, so no Search Console. The
Planner collector is blocked until a Basic developer token exists (C5, ADR 0035 §1 row 3). The
public keyword tools that show volumes sit behind Cloudflare bot checks, which we do not bypass
(D13). So every opportunity scores 0, and the dossier can never pass for a brand like this. The
threshold is right; the missing piece is an approved source of demand.

The founder decided on 2026-12-03 to accept the search volumes they export from their own Google
Ads Keyword Planner. The data is the same as the collector's, just obtained by a person in
Google's own UI: no scraping and no terms problem. The founder wants this rather than waiting
for the token or building a site with Search Console first.

Forces:

- **ADR 0030:** the chat reasons and drafts. Anything it writes that matters takes effect only
  after a person approves it in the Ops Console. The chat must not be able to make up demand.
- **Integrity:** Planner shows most accounts a range ("1K – 10K"), not a number. A stored volume
  must say exactly what Planner showed, where it came from, for which period and targeting, and
  who approved it.
- **Reuse:** insight already owns evidence (ADR 0035). Keywords already merge Search Console
  rankings when they are read (ADR 0044 §3). Approvals already run a person's decision with audit.
- **No loosening:** `DOSSIER_THRESHOLDS` and the scoring formula stay as they are.

## Decision

### 1. A Planner export is an insight record a person approves

- **New records:**
  - `insight.planner_exports`: one export of one brand. It holds:
    - a label (≤ 120 characters);
    - the day it was exported;
    - the period Planner averaged over (from, to; at most 4 years, ending on or before the
      export day);
    - the locations and language it targeted, as Planner showed them (≤ 120 characters each);
    - its rows;
    - a status: `pending_approval`, `approved` or `rejected`.
  - `insight.planner_export_rows`: one row per query, never edited. Each row holds the query key
    (cleaned and lower-cased, the same key the keyword universe uses), the text Planner showed
    (`shown`, ≤ 40 characters, stored exactly) and the range parsed from it (`volume_min`,
    `volume_max`).
- **Submitting:** `POST /v1/tenants/{t}/brands/{b}/insight/planner-exports` (`insight.write`).
  - The chat calls it through the MCP tool `record_planner_export` with the rows the founder
    pasted or attached in the chat. A person can call it too.
  - It is always stored as `pending_approval`. It opens an `insight.planner_export` approval in
    the same transaction. That kind is decided only by the insight module, so the generic
    approvals queue links to the Console page and cannot decide it blind.
  - Limits: 1–2,000 rows (the size of a keyword universe), at most 5 pending exports per brand.
    One query appears once per export.
- **Parsing the shown text** is deterministic, on the server. The chat never types a minimum or a
  maximum. Accepted forms:
  - an exact count: `1300`, `1,300`, `1.3K`;
  - a range: `10 – 100`, `1K-10K`, `100 to 1,000`, `1 พัน – 1 หมื่น`;
  - suffixes `K`, `M` and the Thai units พัน, หมื่น, แสน, ล้าน;
  - separators en dash, em dash, hyphen, `to` and `ถึง`.
    Anything else is refused with the row's index, so the person fixes the row rather than the
    system guessing.
- **Deciding:** `POST …/planner-exports/{id}/approve` or `/reject`, by a user with
  `brand.profile.approve` (the people who confirm personas: Planner volumes are brand
  knowledge). There is no MCP tool for this. Approving does three things in one transaction:
  1. decides the approval;
  2. records one insight evidence row: source `keyword_planner`, method `manual`, with
     - dataset `Keyword Planner export "<label>", <from>–<to>`,
     - an excerpt naming the number of keywords, the targeting and the period,
     - metric `keywords = n`,
     - `observed_on` = the export day,
     - recorded by the approving person;
  3. links the export to that evidence and marks it `approved`.
     Rejecting keeps the rows for the record and adds no evidence.
- **Who records it:** the chat may only submit. A person approves, and only then does the export
  become evidence or demand. This is the same trust model as personas (ADR 0035 §4).

### 2. Evidence: `keyword_planner` allows `manual`, through an approved export only

- `SOURCE_METHODS.keyword_planner` becomes `['api', 'manual']`, and so does the database CHECK.
  - Migration 0050 replaces the CHECK `NOT VALID`.
  - Migration 0051 validates it. It only widens what is allowed, and Squawk wants the two steps
    apart.
- `prepareEvidence` refuses `keyword_planner` + `manual` with 409 `planner_export_required`
  unless the call comes from an export's approval. `record_evidence` and the generic evidence
  endpoint therefore cannot create it.

### 3. Keywords read their Planner volume from the newest approved export

- **Merging on read:** when the keyword universe is read (the list, the opportunity scores, the
  dossier), web asks insight's public service, through the `ResearchSource` port, for the newest
  approved row of each query. This is one query for the whole universe, the same way Search
  Console rankings are merged. Rows from exports older than 365 days do not count (evidence
  freshness, ADR 0035).
  - When a row exists, the keyword's volume becomes `{ min, max, source: 'keyword_planner' }`.
  - The view carries `plannerExport`: the export id, its evidence id, the label, the shown text,
    the export day and the period. A Planner row replaces a `chat_recorded` range: it is the
    better source.
  - Nothing is copied into `web.keywords`, so a later export (or a rejected one) changes the
    read, and the frozen dossier records what was true when it was submitted.
- **What the chat may record:**
  - A keyword whose query the founder's export suggested may be recorded with source
    `keyword_planner`, citing the export's evidence id. The API checks that the query is in that
    approved export and refuses otherwise (409 `not_in_planner_export`).
  - A volume with source `keyword_planner` is still never accepted from the chat. It comes from
    the collector or from an approved export.
- **Scoring and thresholds are unchanged.** A Planner range scores by its midpoint, like any
  range, so `10 – 100` gives 55 searches a month (demand 2).

### 4. Prompts and rules

- **`D13_RULES`** (web contract) now says:
  - Planner data reaches Agency OS only from the collector (blocked until a Basic token) or from
    a person's own export that they approve in the Console.
  - The chat never claims Planner numbers it has not been given. It submits exactly what the
    export shows with `record_planner_export`, and it never types a Planner volume on a keyword.
- **`research_market_and_audience` step 3 and the tool descriptions** tell the chat:
  - when the brand has no Search Console data, ask the founder for a Planner export of the
    seed keywords;
  - submit it;
  - remind the founder to approve it on the brand's Audience tab;
  - after approval, record the export's suggested queries with source `keyword_planner` and its
    evidence id.

### 5. Audit trail and the Console

- **Audit and outbox:** submitting, approving and rejecting each write an audit event and an
  outbox event in the same transaction: `insight.planner_export_submitted`, `_approved`,
  `_rejected`. They carry the ids, the row count and the period, never the rows. The approval
  request keeps the decider and the note. The evidence row keeps the approving person.
- **Console:**
  - The Audience tab gains a "Keyword Planner volumes" card. It lists the exports and their
    status. A pending export shows every row with the text exactly as Planner showed it, plus the
    approve and reject buttons.
  - The approvals queue links `insight.planner_export` requests there.
  - On the brand research tab's keyword table ("วิจัยแบรนด์", ADR 0047), a volume from an export is marked "Planner (export)", with
    the shown text, the label and the export day.
  - The dossier export prints the same marking.

### 6. Security, tenancy and performance

- Both tables have `tenant_id`, FORCE RLS with a tenant policy, UUIDv7 ids, constraints for every
  invariant (status ⇔ approval or evidence, period order, range order, lengths) and no DELETE
  grant. Rows are append-only (trigger). Exports change only their status columns.
- Every text field (label, targeting, query) is cleaned, length-capped and checked for personal
  data. The excerpt goes through the evidence redactor as usual.
- The read for the universe is one indexed query: `(tenant_id, query)` on rows, joined to approved
  exports of the brand, newest first, `DISTINCT ON (query)`. Submitting writes the rows in one
  multi-row insert.

## Consequences

- A brand without a website or a Planner token can reach `opportunities_ranked`, with demand that
  a person vouched for and that cites what Planner showed.
- The founder does a manual step per export. When the Basic token arrives, the collector writes
  the same `keyword_planner` source with method `api`, and exports remain valid history.
- A person could approve a mistyped export. Mitigations:
  - the shown text is stored exactly and parsed on the server;
  - the Console shows every row before approval;
  - Planner's ranges are coarse, so slips are visible;
  - a newer export replaces an older one on read.
- The ADR 0035 TO-VERIFY item (ranges vs exact volumes on a non-spending account) can now be
  answered from a real export. That answer changes nothing here: both forms are accepted.

## Alternatives considered

- **A waiver of the demand factor for no-site brands.** Rejected: it would loosen the quality bar,
  and the founder ruled that out.
- **Letting the chat set `keyword_planner` volumes directly.** Rejected: the chat could invent
  demand, and nothing would show a person what Planner said.
- **A CSV upload in the Console instead of an MCP submission.** Deferred, not rejected. It would
  take the chat out of the transcription. But Planner's CSV is UTF-16 with locale-dependent
  headers, and the founder works in the chat. The approval screen covers the integrity need now.
  An upload can later call the same endpoint.
- **Copying volumes into `web.keywords` on approval.** Rejected: it would need a migration on a
  launch table, a backfill and a rule for which export wins. Merging on read keeps one source of
  truth.
