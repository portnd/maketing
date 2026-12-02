# 0031. Client onboarding, phase 1: a data requirement registry in code and a readiness score

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §8.13, Sprint 7 item 8; ENGINEERING_STANDARDS §2, §4, §5.1;
  ADR [0024](0024-brand-brain-http-api-authorization-and-erasure.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md).

## Context

Each engine needs data from the client before it can run: Brand Brain needs services and
prices, reporting needs GA4 and Search Console access, media needs partner access, a payment
method and an approved budget, and so on (§8.13 step 3). For client #1 this lived in a document
(`docs/client-data-requirements.md`) and people's heads. Nobody could see at a glance what was
missing, who owed it, or whether an engine could start.

Some of this the system already knows: Brand Brain holds the documents and the approved profile,
and the analytics module knows which accounts are connected and synced. The rest (access in
Business Manager, an approved budget, a privacy notice) only a person can confirm.

Since ADR 0030 the AI work happens in Claude chat over MCP. The chat can fetch the brand's
public website with its own web tools; Agency OS stores what it imports and enforces the rules.
The founder has paused PDPA-specific features (consent and erasure workflows); ordinary tenant
isolation and audit still apply.

## Decision

### 1. A module, `modules/onboarding`, with the registry in code

- **Registry:** a typed constant list of requirements, each with a key (`engine.name`), engine,
  level (`blocker`, `important`, `nice_to_have`), a Thai label, how it is obtained (Thai, short),
  a default owner (`agency` or `client`) and a source:
  - `auto`: derived at read time from system data, never stored: Brand Brain documents per kind
    (services and prices, website pages, FAQ, policies, testimonials), an approved brand
    profile, and Search Console, GA4 and Meta Ads connections;
  - `manual`: a person records it: LINE OA Messaging API access, Google Business Profile manager
    access, Business Manager partner access, the ad account's payment method, an approved
    budget, Meta Pixel and CAPI firing, booking data (services, providers, availability, area),
    privacy notice, consent banner, prohibited claims confirmed.
- **Why code, not a table:** the registry changes with the engines that depend on it, so it is
  reviewed and versioned with them. A table would need its own admin screens and migrations for
  what is a product decision. Keys are stable: they are the row keys of recorded statuses.

### 2. Statuses and how automatic ones are derived

- **Statuses:** `missing`, `requested`, `provided`, `verified`, `not_applicable`.
- **Documents of a kind:** `verified` once one is stored and not failed (the system holds the
  material itself); otherwise `missing`. Pending documents count: the chat reads text without
  embeddings.
- **Approved profile:** `verified` (a person approved it), otherwise `missing`.
- **Connection of a provider** (the best of its connections decides): active and synced →
  `verified`; active before the first sync, or paused → `provided`; needs attention or revoked →
  `missing`, with a note saying why.
- **Manual:** as recorded; `missing` with the default owner when nothing is recorded.

### 3. Engine readiness and the score

- **An engine is ready** when every blocker of it is `provided`, `verified` or `not_applicable`.
- **Score**, an integer 0–100, over every requirement that applies:

  `score = floor( Σ weight(level) × credit(status) / Σ weight(level) )`

  - weight: blocker 5, important 3, nice-to-have 1;
  - credit: verified 100, provided 80, requested 0, missing 0;
  - `not_applicable` is left out of both sums; with nothing applicable the score is 100.

- **Why this shape:** blockers dominate because they stop engines; provided data counts for
  less until someone checks it, and asking for data earns nothing. Floor means only "everything
  verified" reaches 100. Integer arithmetic, no floating point.
- **Tested properties (fast-check):** always an integer in 0–100; moving one requirement forward
  (missing → requested → provided → verified) never lowers it; a blocker weighs at least as much
  as an important item, which weighs at least as much as a nice-to-have; 100 exactly when all
  applicable items are verified; 0 while nothing applicable has been received.

### 4. Storage: manual statuses only

- **Table:** `onboarding.requirement_statuses` (migration 0018), primary key
  `(tenant_id, brand_id, requirement_key)`, composite foreign key to `brand_brain.brands`.
  - CHECKs: key format, status, owner, note 1–1,000 characters, evidence link https only and at
    most 2,048 characters, `verified` needs a note or a link, who changed it.
  - ENABLE + FORCE RLS for `agency_app`; SELECT, INSERT, UPDATE only (no DELETE: "not
    applicable" or "missing" is a status); `updated_at` trigger.
- **Automatic requirements are never stored**, so they cannot drift from the data they describe.

### 5. Other modules' facts come through ports

- **Ports in the onboarding module:** `BrandFactsSource` (documents per kind and the approved
  profile) and `ConnectionFactsSource` (connections and sync progress).
- **Adapters in the API composition root** use the other modules' public services:
  - Brand Brain gains `summarizeBrand`: one grouped count per kind and status plus the approved
    version, in one tenant-scoped transaction, without text;
  - analytics' existing `listConnections`.
- **No cross-module reads of tables.** A test in the API checks that every document kind and
  provider the registry names exists in those modules.

### 6. API, Console and MCP

- **API:**
  - `GET /v1/tenants/{t}/brands/{b}/onboarding/readiness` (`brand.read`) returns the score, the
    engines and every requirement;
  - `PUT …/onboarding/requirements/{key}` (`brand.write`) records a manual requirement
    (replaces what was recorded). Automatic keys are refused (400), unknown keys are 404.
  - Every change is audited as `onboarding.requirement_status_changed` in the same transaction,
    with the key and status only: the note is free text and may name people.
- **Console:** a "ความพร้อมของข้อมูล" tab per brand: the score, engine badges, and the checklist
  grouped by engine; manual rows have a form for status, owner, note and evidence link.
- **MCP** (ADR 0030 pattern, the caller's own token):
  - `get_data_readiness` (read-only);
  - `add_brand_document`: adds a document through `POST …/documents` (`brand.write`). Kinds come
    from Brand Brain's contract; text is capped at 200,000 characters per call to fit one MCP
    request; the same content returns the existing document;
  - `set_requirement_status`: manual requirements only;
  - prompt `onboard_brand`: check readiness, import the brand's own website pages (fetched by the
    chat), mark what the pages show as `provided` with the page as evidence (never `verified`),
    then list what to ask the client.
- **Untrusted content:** imported pages are stored as data, and the tool descriptions and the
  prompt say so. A planted instruction can at most add a document or mark a manual item
  `provided` with a visible note and link, which a person reviews in the Console.

## Alternatives considered

### Registry as a database table

- **Pros:** editable without a deploy.
- **Cons:** needs admin screens, seeding and migrations for each change, and the engines'
  code would still have to agree with it.
- **Why not chosen:** requirements change with engines, which ship as code anyway.

### Store automatic statuses too (synced by a job)

- **Pros:** one table to read.
- **Cons:** a second copy of facts that live elsewhere; it goes stale between runs and needs a
  scheduler.
- **Why not chosen:** deriving at read time costs three small reads and is always correct.

### Score as the share of satisfied requirements

- **Pros:** simplest to explain.
- **Cons:** a missing budget counts the same as a missing testimonial; provided and verified
  look the same.
- **Why not chosen:** the score should move with what actually unblocks engines.

## Consequences

- **The team sees per brand what is missing, who owes it and which engines can start.** §8.13's
  DoD asks that every blocker has a status, an owner and evidence; `verified` cannot be recorded
  without evidence.
- **Phase 2 (Sprint 8)** builds on this: automatic public-data scans, a form that asks the client
  only what is missing, automatic access checks, and readiness gating engine start.
- **Adding a requirement** is a code change in the registry (with its tests); an automatic one
  may need a new fact in a port.
- **Not built (paused by the founder):** consent and erasure workflows. A removed brand still
  needs its rows handled by offboarding (Sprint 7 item 10), like other brand data.
