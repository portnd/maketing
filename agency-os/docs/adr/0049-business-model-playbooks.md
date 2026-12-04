# 0049. Business-model playbooks: how a brand sells decides its conversions, guards, engine order and wording

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Founder (sole decision-maker; decided 2026-12-04), Claude
- **Related:** ACTION_PLAN §3.3, §8.5, §8.13, §8.15 (D14); ENGINEERING_STANDARDS §2, §4.1, §4.3,
  §5, §5.1, §6; ADR [0031](0031-onboarding-data-readiness.md),
  [0035](0035-research-sources-and-insight-model.md),
  [0037](0037-content-engine.md), [0040](0040-growth-content-loop.md),
  [0044](0044-web-launch-projects-and-research-foundation.md),
  [0047](0047-brand-research-programs.md).

## Context

Every engine was written for client #1, a wellness business selling sound-healing sessions at
home and workshops for companies. The assumption is baked in:

- **Conversions.** `line_add | booking_request | b2b_quote` are hard-coded in database CHECKs
  (content items 0026, growth lessons 0026, insight personas 0028), domain enums (content items,
  growth tracking links and landing pages, insight personas, the research scope and launch brief),
  API and MCP schemas and Console labels.
- **Guards.** The health-condition guard (insight) runs on every persona, finding, research scope
  and dossier; the claims checker and the brand answerer describe a sound-healing business; MCP
  prompts and tool descriptions carry sound-healing examples; the owned-audience "local" intent
  knows only Bangkok.
- **Onboarding.** The Data Requirement Registry assumes a booking business for every brand.

Client #2 is a quote-based solar installer in Lampang: residential 3/5/10 kW systems, hybrid with
battery, factory and commercial rooftops. Leads arrive by phone, LINE or a form, then a free site
survey, then a quotation. Its copy must never promise a guaranteed payback, a "zero electricity
bill" or a guaranteed buyback; savings and payback are estimates. The founder decided on
2026-12-04 that the platform supports many business models, starting now.

## Decision

### 1. Business model and claim packs on the brand

- `brand_brain.brands.business_model`, nullable, closed CHECK list: `service_booking`,
  `quote_project` (installers, contractors), `b2b_sales`, `ecommerce`, `local_retail`, `lead_gen`.
- `brand_brain.brands.claim_packs text[] NOT NULL DEFAULT '{}'`, closed list `health_wellness`,
  `financial_return` (savings, payback and returns only as estimates), `regulated_finance`
  (never guaranteed or risk-free returns). Empty means none applies (the plan's `none` value is the
  empty list, so "none" and a pack can never be combined).
- **No backfill.** Production holds client #1's brands and JE Solar (in the internal workspace);
  no stored fact identifies a wellness brand safely (names are free text, the profile is
  optional). Existing brands stay `NULL`, and `NULL` resolves to the **legacy playbook**: exactly
  the behaviour before this ADR (B2C converts by `line_add` or `booking_request`, B2B by
  `b2b_quote`, every engine in registry order, `health_wellness` always on). A person sets the real
  model in Console; nothing that worked before changes until then.
- Set by `PUT /v1/tenants/:t/brands/:b/business-model` under **`brand.profile.approve`**: removing
  `health_wellness` switches the health guard off and the packs decide which claims are checked,
  so it is a sign-off like approving the profile, not routine authoring (`brand.write`). Audited as
  `brand.business_model_set` with the previous values. The brand view (`GET /brands`,
  `GET /brands/:b`, MCP `list_brands`, `get_brand_profile`) exposes both.

### 2. A playbook registry in code (`modules/onboarding/src/domain/playbooks.ts`)

Pure data and functions, versioned with the engines that read them (like the Data Requirement
Registry, ADR 0031), exported through the dependency-free subpath `@agency-os/onboarding/contract`
(allowed in `.dependency-cruiser.cjs`; onboarding depends on no engine module, so no cycle). Per
model: the lead conversions each audience may convert by and its default, the recommended engine
order, suggested claim packs, CTA wording (Thai) per conversion, the channel mix per audience,
and prohibited-claim seeds; per pack: prohibited-claim seeds (Thai and English).
`resolvePlaybook({ businessModel, claimPacks })` gives the playbook a brand runs on, with its
content goals (every lead conversion, then `awareness`); `playbookGuide()` renders all playbooks
as text for MCP prompts.

Engines reach the brand's model through their own ports (the composition root implements them
over Brand Brain's public service), never by reading `brand_brain` tables.

### 3. Conversions generalized

- Closed set: `line_add, booking_request, quote_request, b2b_quote, phone_call, form_lead,
purchase, awareness` (`awareness` is a content goal only, never a lead).
- **Database** keeps the outer bound: content goals and lesson scope goals are in the closed set;
  personas keep an audience rule that is the union over every playbook (a consumer never asks for
  a B2B quote; a company never books, asks for a consumer quote or buys as a consumer). Each new
  CHECK is added `NOT VALID` and the narrow one dropped in 0046; 0047 validates them (SHARE UPDATE
  EXCLUSIVE only). Every row the old CHECKs accepted, the new ones accept.
- **Domain** applies the brand's playbook: a persona's lead goal and a scope/brief audience's
  primary conversion must be one the playbook allows for that audience; a content item's goal
  must be in the playbook's content goals. Refusals are `CONFLICT` with the allowed list.
- **Landing pages.** `growth.settings` gains `quote_request_landing_url`,
  `phone_call_landing_url`, `form_lead_landing_url`, `purchase_landing_url` (nullable, https
  CHECK). A tracking link uses the goal's page, else the default page; `awareness` uses the
  default. Columns, not a map table: the set is closed by CHECK, settings stay one row per brand
  read in one statement, and nothing has to be copied (see Alternatives).

### 4. Vertical guards follow the claim packs

- The health-condition guard (personas, findings, research scope and launch brief) and the
  dossier check `no_health_segmentation` apply when the brand's resolved packs include
  `health_wellness` (always for legacy brands). Without it the dossier check still appears, in
  catalogue order, and passes as "not applicable" so stored dossiers keep one shape.
- `financial_return` adds deterministic checks to the content guardrails: guaranteed payback,
  zero-bill and guaranteed-return phrases (Thai and English) are findings, and a savings, payback
  or return statement without estimate framing (โดยประมาณ, ประมาณการ, estimated, …) is a finding
  too. `regulated_finance` adds the guaranteed and risk-free return phrases.
- The claims checker and the brand answerer build their instructions from the brand's model and
  packs (health rules only with `health_wellness`, estimate rules with `financial_return`), not
  from a fixed sound-healing description.

### 5. Prompts and descriptions

MCP prompts quote `playbookGuide()` and tell the chat to follow the brand's playbook (read from
`get_brand_profile`); tool descriptions name conversions generically, without sound-healing
examples. The owned-audience "local" intent uses the brand's approved `serviceAreas` (plus
near-me words), not Bangkok only.

### 6. Readiness follows the playbook (still report only)

The registry gains engines `content`, `pipeline` and `web` (each with one manual blocker:
publishing access, the lead handler, website/DNS access). Requirements carry `appliesTo` (absent:
every model): booking data only for `service_booking`, the lead handler where leads are worked
(`service_booking`, `quote_project`, `b2b_sales`, `lead_gen`), the Google Business Profile manager
where local search matters. The report counts only requirements of engines in the playbook's
order that apply to the model, lists engines in that order, and returns `businessModel`,
`claimPacks` and `engineOrder`. Gating stays Phase 2.

### 7. Choices made while building

- **Content goals per playbook, not per audience.** A content item's goal must be one of the
  playbook's content goals; the playbook does not tie an item's audience to a conversion (the
  persona check already covers audience fit). An item that keeps the goal it already had is not
  refused, so a brand whose model changes can still edit its old items.
- **Estimate framing** is judged on title and body together: one estimate marker frames every
  savings or payback figure in them. Hashtags and media notes are checked for pack phrases, not
  for framing. `regulated_finance` has phrase checks only. `GuardrailRules.claimPacks` is optional,
  so other callers of the guardrail matcher are unchanged; legacy brands resolve to
  `health_wellness` only, which has no fixed phrase list here, so their checks are unchanged.
- **Claims checker.** One category, `financial_guarantee`, serves `financial_return` and
  `regulated_finance`. A brand without a model gets the previous instructions word for word
  (frozen copies pinned by tests), so the existing golden evals stay valid.
- **MCP pre-call checks** (`propose_persona`, `propose_finding`, `save_research_scope`,
  `save_launch_intake`) read the brand first (one extra `GET /brands/:b`) and check against its
  playbook, instead of a union list that would wrongly accept or refuse per brand. The
  `draft_brand_profile` prompt tells the chat to take the brand's model from `list_brands` (the
  first profile has no approved version to read the playbook from).
- **Console forms** offer the union of conversions an audience can have; the API refuses what the
  brand's playbook does not allow (`conversion_audience_mismatch`). The business-model form is
  shown only to roles with `brand.profile.approve`.
- **Health terms in opportunity titles** are still excluded automatically for every brand: the
  conservative choice, since demand for a health condition is never a segment.
- `GOALS_BY_AUDIENCE` is removed from the insight contract; every caller reads the playbook.
- **API contract.** New enum values in responses (conversions, finding kinds, readiness engines)
  are listed in `apps/api/openapi-breaking-allowlist.txt`; our Console and MCP server are the only
  clients and are updated in the same change.

## Alternatives considered

### Keep wellness hard-coded and special-case the solar client

- **Pros:** least code now.
- **Cons:** every new client repeats it; wellness rules (health guard) misfire on unrelated
  verticals and missing rules (financial claims) are never checked.
- **Why not chosen:** the founder decided to support many business models.

### Backfill existing brands as `service_booking` + `health_wellness`

- **Pros:** no `NULL` handling.
- **Cons:** the internal workspace already holds JE Solar; a blanket backfill would mark it
  wellness. Matching names or profile text is guesswork.
- **Why not chosen:** `NULL` → legacy playbook gives the same behaviour safely, and a person sets
  the true model.

### A landing-page map table `growth.landing_pages(tenant, brand, goal, url)`

- **Pros:** a new conversion needs no column.
- **Cons:** a new table with RLS, isolation tests and a data copy from the existing columns
  (expand → migrate → contract across releases) for a set the CHECK keeps closed anyway.
- **Why not chosen:** four nullable columns are backward compatible in one migration; revisit if
  the conversion set grows past ten.

### Playbooks as database rows

- **Pros:** editable without a deploy.
- **Cons:** playbooks change engine behaviour (guards, conversions); they must be reviewed and
  tested with the code that reads them.
- **Why not chosen:** same reasoning as the registry in ADR 0031.

## Consequences

### Positive

- A solar installer, a shop or a B2B seller runs on its own conversions, guards and wording;
  client #1 keeps exactly its behaviour until someone sets its model.
- Financial claims get a deterministic check; health rules stop misfiring outside wellness.
- Readiness shows only what the brand's model needs, in the order to bring engines up.

### Negative

- Every brand has to be classified by a person (Console brand settings).
- New engines in the registry add manual requirements, so existing brands' readiness scores drop
  until those are recorded (report only, gates nothing).
- `growth.settings` has one column per lead conversion.

## How it is enforced

- **Database.** CHECKs on `business_model`, `claim_packs` (subset, no NULLs, at most 3), the
  widened conversion CHECKs and the https CHECKs on the new landing-page columns; schema tests.
- **Domain tests.** Playbook invariants (every playbook's conversions inside the per-audience
  union the persona CHECK enforces, defaults inside the lists, Thai CTA per conversion, engine
  order), legacy resolution, property tests; persona, scope, content-goal and guard tests per
  playbook; financial guardrail phrases and estimate framing in Thai and English.
- **API, MCP, Console.** Route × role matrix for the business-model route; brand views and
  `get_brand_profile` playbook output; prompt tests pin the playbook guide.
- **Evals.** Profile extraction, claims check and brand research suites gain fictional
  `quote_project` (solar) and `ecommerce` cases.

## Revisit triggers

- A client whose model is not on the list, or a vertical with its own regulated claims: add a
  model or a pack (CHECK + registry + tests in one change).
- Readiness gating (Phase 2): decide whether `appliesTo` and engine order gate engines.
- The conversion set grows past ten: move landing pages to a map table.
