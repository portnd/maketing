# 0035. Research sources and the insight model: evidence → finding → persona, confirmed by a person

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Founder (sole decision-maker; D9, D13 and D14 approved 2026-12-02), Claude
- **Related:** ACTION_PLAN §3.3, §8.5.3, §8.10, §8.12, §8.14, §8.15 (especially §8.15.4 and
  §8.15.9), decisions D13, D14 and D15; ENGINEERING_STANDARDS §2, §4, §4.5, §5, §5.1, §6; ADR
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0033](0033-web-engine-design-directions-site-workspaces-and-hosting-targets.md) (amended by
  this ADR), [0037](0037-content-engine.md), [0040](0040-growth-content-loop.md),
  [0041](0041-learning-content-creator.md).

> **Amended by [ADR 0044](0044-web-launch-projects-and-research-foundation.md) (2026-12-03).** The
> launch research artefacts (keyword universe, competitor gaps, content opportunities, GEO and
> performance baselines) live in schema `web` with the launch project, citing this module's
> evidence and personas; §6's "added to schema `insight`" no longer applies.
>
> **Amended by [ADR 0045](0045-keyword-planner-volumes-from-a-founder-export.md) (2026-12-03).**
> Keyword Planner (§1 row 3) also allows method `manual`, written only when a person approves
> their own Planner export in the Console (`insight.planner_exports`); `record_evidence` cannot
> create it.

> **Amended by [ADR 0047](0047-brand-research-programs.md) (2026-12-04).** The research artefacts
> belong to the brand's research program (one per brand, shared by every engine), not to a launch
> project; they still cite this module's evidence and personas.

## Context

ADR 0033 (Web Engine) and ACTION_PLAN §8.15.9 require this ADR before any Web 0 code. It must
record three things: which research sources Agency OS may use and under what conditions (the
outcome of every **TO VERIFY** in the §8.15.4 table), the evidence / finding / persona model, and
how the human gates work.

The same model is needed in three places, and §8.5.3 says to build it once:

- **Content:** Claude should write for a named segment, in its words, about its pain points, with
  its call to action. Leads should then be reported per segment.
- **Growth Content Loop (ADR 0040):** briefs and lessons should be able to say who a post was for.
- **Web Engine (§8.15):** the Research Dossier needs findings and personas backed by evidence, and
  two gates: `research_approved` and `personas_confirmed`.

The founder's rules (2026-12-02) are non-negotiable:

1. Personas are built only from aggregated or de-identified evidence. Nothing about an individual
   is stored.
2. **Never segment or target by health condition.** That is sensitive data under PDPA and against
   Meta's advertising policy. Use stress or rest framing instead of a condition's name, in line with
   the §3.3 guardrails.
3. A person confirms every persona before it is used.

Reasoning stays in Claude chat over MCP (ADR 0030). The server validates, stores, computes
deterministic aggregates, enforces permissions and runs approvals. It never calls a model.

## Decision

### 1. Research sources and their conditions (D13)

D13 approved the §8.15.4 table: official APIs, plus the chat reading public pages one at a time.
No crawling, no personal data, and Pantip only after checking its terms. Each TO VERIFY item was
checked on 2026-12-03 against the provider's official documentation:

| #   | Source (`source_type`)                                                                                                         | How obtained (`method`)        | Outcome of the check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Status                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Brand analytics: `search_console`, `ga4`, `meta_ads`                                                                           | `first_party` (warehouse)      | Already synced (ADR 0028). GA4 dimensions synced today are channel group, source, medium, campaign, landing page and device; there is no age, gender or region, and Meta rows are per campaign. §2 below reads only these.                                                                                                                                                                                                                                                                                                                                                                                                                         | Usable now                                                                                                                                                                                                                                                                                              |
| 1   | `booking`, `b2b_icp`                                                                                                           | `first_party`                  | Read through the booking and pipeline modules' public services: counts only, small groups merged (§2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Usable now                                                                                                                                                                                                                                                                                              |
| 2   | `brand_conversations` (LINE, unanswered questions), `brand_reviews`                                                            | `first_party`, `chat_web`      | Words from customers need a PDPA basis per the data catalog. Excerpts are redacted (§3), and the Feedback Loop (ADR 0038) already stores questions de-identified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Usable, de-identified only                                                                                                                                                                                                                                                                              |
| 3   | Google Ads Keyword Planner (`keyword_planner`)                                                                                 | `api`                          | [Access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels): Explorer access **excludes** `KeywordPlanIdeaService` and every `KeywordPlan*` service. Basic or Standard access is required, and Basic needs brand verification of the Cloud project, then an application. Test access only reaches test accounts. Volumes are documented as "approximate monthly searches". No official source says an account must spend to see exact volumes rather than ranges.                                                                                                                                                  | **Blocked** until a Basic token (C5). **TO VERIFY:** the volume-range question, by a live test (owner: Marketing Engineer, Web 0)                                                                                                                                                                       |
| 4   | Google Trends (`google_trends`)                                                                                                | `chat_web` (page), later `api` | [Trends API](https://developers.google.com/search/apis/trends) is still **alpha**: Google is accepting applications for testers and gives no GA date. It returns 5 years of consistently scaled data (not re-scaled 0–100), by day, week, month or year, with country and region comparisons.                                                                                                                                                                                                                                                                                                                                                      | Chat reads the Trends page and cites the URL; apply for the alpha (C13)                                                                                                                                                                                                                                 |
| 5   | Google results, People Also Ask, AI Overviews (`serp`)                                                                         | `chat_web`                     | Read by the chat's own search, at most 30 queries per round. No SERP scraper.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Usable                                                                                                                                                                                                                                                                                                  |
| 6   | Competitor sites (`competitor_site`)                                                                                           | `chat_web`                     | Public pages, robots.txt respected, our own observations, no copied text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Usable                                                                                                                                                                                                                                                                                                  |
| 7   | PageSpeed Insights / CrUX (`pagespeed`)                                                                                        | `api`                          | [CrUX API](https://developer.chrome.com/docs/crux/api): an API key, free, 150 queries per minute per project, no paid tier. The PageSpeed Insights [docs](https://developers.google.com/speed/docs/insights/v5/get-started) take an API key but state no price or quota.                                                                                                                                                                                                                                                                                                                                                                           | Usable. **TO VERIFY:** the PSI quota, from the Cloud Console (owner: Marketing Engineer, Web 0)                                                                                                                                                                                                         |
| 8   | Google Places API (New) (`google_places`)                                                                                      | `api`, `chat_web`              | [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) and the [service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) (§3, §15.3): only `place_id` may be stored indefinitely, and coordinates for at most 30 days. Names, addresses and **reviews must not be stored**. [Place Details](https://developers.google.com/maps/documentation/places/web-service/place-details) returns at most five reviews per place. Shown reviews need author credit and a link.                                                                                                                | Evidence stores **our own aggregate observation** (rating, review count, theme counts) with the place's Maps URL. No review text, no names.                                                                                                                                                             |
| 9   | YouTube Data API v3 (`youtube`)                                                                                                | `api`, `chat_web`              | [Quota](https://developers.google.com/youtube/v3/determine_quota_cost): since 2026-06-01, `search.list` has its own bucket of 100 calls per day, apart from the 10,000 units. The [developer policies](https://developers.google.com/youtube/terms/developer-policies) (III.E.4) allow statistics and comments that users did not authorise to be kept **at most 30 days**, then refreshed or deleted. No new metrics derived from API data, and no aggregation across channels with different owners (III.E.2).                                                                                                                                   | Collector (phase B) keeps raw stats ≤ 30 days. Evidence keeps our dated observation and a link. Budget quota per brand (C12).                                                                                                                                                                           |
| 10  | TikTok Creative Center (`tiktok_creative_center`), Instagram and Facebook public pages (`instagram_public`, `facebook_public`) | `chat_web`; Instagram `api`    | The [TikTok Research API](https://developers.tiktok.com/doc/about-research-api) is for independent, not-for-profit researchers in listed regions. An agency is not eligible, and Thailand is not listed. The Commercial Content API covers EU ads only. Creative Center does not need a login (some views do). [Instagram hashtag search](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/hashtag-search) needs a Business or Creator account, `instagram_basic` plus the _Instagram Public Content Access_ feature (both through App Review), and allows at most 30 unique hashtags per rolling 7 days. | Chat reads public pages. Instagram API only after App Review. **TO VERIFY:** Creative Center reuse terms (owner: Strategist, Web 0)                                                                                                                                                                     |
| 11  | Meta Ad Library (`meta_ad_library`)                                                                                            | `chat_web`                     | The [`ads_archive` reference](https://developers.facebook.com/docs/graph-api/reference/ads_archive/) returns ads that reached no EU location only when they are about social issues, elections or politics. Ordinary ads shown only in Thailand are **not** in the API. The [Ad Library site](https://transparency.meta.com/researchtools/ad-library-tools/) shows all active ads.                                                                                                                                                                                                                                                                 | Chat reads the site one advertiser at a time (resolves the ADR 0040 phase B item)                                                                                                                                                                                                                       |
| 12  | Pantip (`pantip`), public groups and blog reviews (`public_community`)                                                         | `chat_web`                     | Pantip's [rules](https://pantip.com/about/tos) are a posting code of conduct. They contain no clause on copying, quoting or automated access. [robots.txt](https://pantip.com/robots.txt) blocks five named crawlers and `/ads.php`. Posts remain their authors' work.                                                                                                                                                                                                                                                                                                                                                                             | **D13 condition met** for reading single public threads by hand: a summary in our words, a link, no usernames. Automated collection stays forbidden. **TO VERIFY** with Pantip what its "Certified Developer" programme allows before any automation (owner: Strategist). Closed groups are never used. |
| 13  | AI search (`ai_search`)                                                                                                        | `chat_web`, `api`              | The 20 standard questions per brand, through normal use or official APIs. Answers are summarised and their cited sources recorded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Usable (GEO baseline, §8.6)                                                                                                                                                                                                                                                                             |
| 14  | Licensed Thai social listening                                                                                                 | `vendor`                       | Waiting on D15 (a DPA and an R11 assessment).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | **Not in the closed list** until D15 is decided                                                                                                                                                                                                                                                         |
| —   | `client_interview`                                                                                                             | `manual`                       | Notes from talking to the client or its staff (for example the B2B sales lead), recorded as our summary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Usable                                                                                                                                                                                                                                                                                                  |

How these rules are enforced:

- **A closed list.** `source_type` and `method` are closed lists in the insight domain and in
  database CHECKs, and each source type allows only the methods in the table. For example, Pantip
  allows only `chat_web` and Keyword Planner only `api`.
- **Citations.** Public sources need an https URL. First-party sources need a dataset label (for
  example "Search Console, 90 days to 2026-12-01").
- **Licensed listening (row 14)** is added by a new migration and an amendment to this ADR once D15
  is decided.

### 2. Owned evidence: a deterministic read model, with no new connectors

`GET …/insight/owned-audience` returns aggregates over 7–180 days (90 by default) from data
Agency OS already holds. It reads them through each owning module's public API:

- **Search Console:** the top queries by impressions, and "themes". The themes are intent buckets
  found by a fixed term list (price, location / near me, reviews, how-to / what is, corporate /
  team) plus the most frequent whitespace tokens. Thai queries without spaces stay whole tokens,
  which is a documented limit. Queries that hold personal identifiers are dropped. Queries that
  name a health condition are kept, but flagged `mentionsHealthCondition`, so the chat reframes
  them instead of building a segment on them.
- **GA4:** sessions and key events per channel group, device category and landing page. These are
  the dimensions already synced.
- **Meta Ads:** per campaign: impressions, clicks, leads and spend.
- **Booking:** counts per service and per area, and the repeat rate (customers with two or more
  bookings in the window, among identified customers). It goes through the booking module's
  `listBookings` and catalogue services: ids and counts only, never customer data. Groups with
  fewer than 3 bookings are merged into "other" so no small cell points at a household.
- **B2B ICP:** the brand's industries, size bands, regions and roles from the pipeline settings.

The chat cites these by recording evidence with a first-party source type and a dataset label.

### 3. The model: evidence → finding → persona (schema `insight`, migration 0028)

Every table has `tenant_id`, FORCE RLS, UUIDv7 ids, constraints for each invariant, and no DELETE
grant.

- **`insight.evidence`** holds one observation per row:
  - source type, method, an https URL and/or a dataset label;
  - the **excerpt**: at most 500 characters in our own words, de-identified;
  - an optional aggregate metric (label and number);
  - the observed date (at most 365 days back, never in the future), and who recorded it.

  The excerpt goes through Brand Brain's public `redactPersonalData`, and the redacted text is what
  is stored. Text that still looks personal after that is refused (`personal_data_in_evidence`):
  a social handle, or a link to a personal profile (Facebook, Instagram, TikTok `@`, LINE,
  Pantip profile). Evidence is never edited: a correction is a new row.

- **`insight.findings`** plus **`insight.finding_evidence`**: a finding is one statement, of kind
  `pain_point`, `desire`, `objection`, `language`, `channel` or `trigger`, optionally for `b2c` or
  `b2b`, linked to 1–20 evidence rows of the same brand.
  - **Strength is computed when read, never stored:** `supported` when the finding has at least 3
    evidence rows from at least 2 source types (`FINDING_RULE`), otherwise `weak`. That is
    §8.15.4's "hypothesis" label.
  - Evidence can be added to a finding later. Its text never changes.
- **`insight.personas`** plus **`insight.persona_findings`**: a name, `b2c` or `b2b`, a
  description, 1–30 linked findings, and the lead goal and CTA that fit it (D14).
  - The goal is checked against the audience: `b2c` takes `line_add` or `booking_request`; `b2b`
    takes `b2b_quote`.
  - A persona's strength and freshness come from the evidence behind its findings.
- **`content.items.persona_id`** (nullable, with a foreign key to `insight.personas`): a content
  item may name the persona it is written for. Only a `confirmed` persona of the same brand can be
  set. An item keeps its persona if that persona later goes stale or is retired.

### 4. Persona lifecycle and the human gate

```
draft ──submit──▶ pending_confirmation ──confirm──▶ confirmed ──(weekly: newest evidence > 8 weeks)──▶ stale
                         │                              │                                             │
                         └──reject──▶ rejected          └──────────────────retire─────────────────────┴──▶ retired
stale ──submit (needs evidence < 8 weeks)──▶ pending_confirmation ──reject──▶ retired (a rejected re-confirmation)
draft, rejected ──retire──▶ retired
```

- **Submitting** opens an approval request of kind `insight.persona` through the approvals
  module's scoped unit of work, in the persona's own transaction.
  - The kind is in `moduleDecidedKinds`, so it is decided only through the insight routes, under
    the insight module's own permission check.
  - The summary in the approvals queue holds ids, the name, the audience, the goal, the finding
    count and the strength. No evidence text.
- **Confirming or rejecting needs `brand.profile.approve`:** the Creative Director side
  (`agency_owner`, `creative`) and the client side (`client_admin`, `client_approver`).
  - A persona describes the brand's customers, the same kind of brand knowledge as the profile.
  - §8.15.4 has the client confirm personas.
  - A new permission would duplicate the same set of roles.
- **Personas are not edited.** A draft or rejected persona is retired and a new one proposed, so
  every confirmation refers to exactly the text that was confirmed.
- **Freshness (ADR 0041 §5).** The worker re-checks confirmed personas every Monday at 10:30
  Bangkok time. A persona whose newest evidence is older than **8 weeks** (`PERSONA_FRESHNESS`,
  the same period as stale lessons) becomes `stale`. It stays listed and labelled, and content can
  no longer newly choose it.
  - Re-submitting a stale persona is refused until fresh evidence (less than 8 weeks old) is
    linked through its findings.
  - Retiring is a direct `insight.write` action: taking a persona out of use is the safe direction.
- **Audit and outbox, in the same transaction:** every transition writes an audit event and an
  outbox event (`insight.persona_submitted`, `_confirmed`, `_rejected`, `_stale`, `_retired`).
  Evidence and findings write `insight.evidence_recorded` and `insight.finding_proposed`. Events
  carry ids only.

### 5. The health-condition guard

`checkHealthSegmentation` is a pure function in the insight domain. It runs on every finding
statement and on a persona's name, description and CTA, and anything that matches is refused
(`health_condition_segmentation`) with a hint to use stress or rest framing.

- **How it matches.** It runs Content's public guardrail matcher (`checkGuardrails`, now exported
  from `@agency-os/content/contract`) over a fixed Thai and English list (`HEALTH_CONDITION_TERMS`).
  - The text is normalised first: NFC/NFKC, invisible characters removed, Thai spacing and vowel
    look-alikes folded.
  - Thai terms match anywhere. Latin terms match whole words, plus plural or past suffixes.
- **What the list holds:**
  - generic markers: โรค, ป่วย, ผู้ป่วย, disease, disorder, syndrome, patient, diagnosed;
  - named conditions: insomnia / นอนไม่หลับ, depression / ซึมเศร้า, cancer / มะเร็ง, diabetes /
    เบาหวาน, office syndrome / ออฟฟิศซินโดรม, and others;
  - health states: pregnancy / ตั้งครรภ์, menopause / วัยทอง, and others.
- **Limits, stated plainly:**
  - **It is a word list, not understanding.** A paraphrase that names no listed term passes (for
    example "people who can't sleep for months"), as do misspellings and transliterations the list
    lacks. A person confirming each persona is the real control. The guard only stops the obvious
    cases before they reach that person.
  - **False positives happen and are accepted:** "patient" as an adjective, "stroke" of a brush.
    The refusal names the term, so the author can rephrase.
  - **Evidence excerpts are not blocked.** Recording that people search "นอนไม่หลับ" is a true,
    de-identified observation of demand. The rule applies where segmentation happens: in findings
    and personas.
  - **The list is code and can change.** Changing it needs a reviewed change with tests. The Thai
    terms should be reviewed by the lawyer, together with the §3.3 list.

### 6. One model for Content, Growth and the Web Engine

- **Content.** Items carry `persona_id`. When a persona is chosen, the MCP writing prompts
  (`content_creator`, `write_post`, `content_plan_week`) tell Claude to call `list_personas` and
  write in that persona's language, about its pain points, with its CTA and lead goal. Guardrails
  and the approval gate are unchanged.
- **Leads per persona.** `GET …/insight/persona-leads` computes this read model from content
  (published items with a persona, through content's public insights reader) and analytics (GA4
  content campaigns and Meta campaigns, through the analytics growth data store).
  - It uses the ADR 0040 §3 attribution rule: `ct-<12 hex>` campaign codes and 30 days from
    publication. The rule is re-implemented in the insight domain, and a test pins its codes to
    Growth's exported `campaignCode`. The growth module's internals are not touched, so it and
    Level 1 learning can evolve separately.
  - The rule must change in both places together; the parity test fails otherwise.
- **Web Engine.** The Research Dossier (§8.15.4) reads the same evidence, findings and personas.
  The `web.launch.research_approved` and `web.launch.personas_confirmed` gates are stage gates on
  the launch project in `modules/web`, built in a later Web 0 slice.
  - They are approval kinds, like `insight.persona`.
  - `personas_confirmed` can pass only when every persona the dossier names is `confirmed`.
  - The automatic quality checks of §8.15.4 (evidence counts per source type, persona strength)
    are computed from this model.
  - Keyword universe, competitor gap table, content opportunities and the GEO baseline are not in
    this slice. They will be added to schema `insight` with their own migrations.
- **Deviation from §8.15.9:** the plan listed a separate `sources` table and versioned personas.
  This slice keeps the source inline on each evidence row, with type, method, URL or dataset.
  Personas are immutable once submitted: a change is a new persona, and the old one is retired.
  This gives the same audit trail with fewer joins.

### 7. Permissions

| Permission              | Roles                                                                   | Why                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `insight.read`          | every role                                                              | Aggregates and de-identified public text, as `growth.read` and `content.read`.                                                   |
| `insight.write`         | `agency_owner`, `strategist`, `creative` (§8.15.9)                      | The people who research and author the brand's strategy. They record evidence, propose findings and personas, submit and retire. |
| `brand.profile.approve` | existing: `agency_owner`, `creative`, `client_admin`, `client_approver` | Confirms or rejects a persona (§4).                                                                                              |

## Alternatives considered

### Let the chat keep personas in its own memory or in a Brand Brain document

- **Pros:** nothing to build.
- **Cons:** there is no evidence trail, no confirmation gate and no freshness. Content cannot be
  tagged and leads cannot be counted per persona. The health rule could not be enforced.
- **Why not chosen:** it fails the founder's three rules.

### A trained classifier to detect health segmentation

- **Pros:** it would catch paraphrases.
- **Cons:** ADR 0030 rules out server-side model calls. A model is not deterministic and needs a
  labelled set we do not have.
- **Why not chosen:** a deterministic list plus human confirmation is testable now. The ADR 0030
  eval route stays open for a later prompt-level check.

### Computing leads per persona inside `modules/growth`

- **Pros:** one attribution implementation.
- **Cons:** another agent is changing growth's internals at the same time (Level 1). Growth's public
  API exposes only the top 20 items.
- **Why not chosen:** a parity test keeps the duplicated rule honest. This can be revisited once
  growth exposes per-item results publicly.

## Consequences

### Positive

- One evidence trail serves posts, playbook lessons and the website, so findings are traceable to
  sources (§8.15.11).
- Health segmentation is stopped by code and by a person, and its limits are written down.
- The research rules are checked against official terms, and the remaining unknowns are named with
  owners.

### Negative

- Two copies of the attribution rule, held together by a test.
- The owned read model cannot see demographics, because GA4 has no age, gender or region dimension
  synced. Adding those dimensions is a change to the analytics module (ADR 0028), and Google
  signals must be enabled on the client's property.
- A weekly re-check adds a schedule to the worker.

## How it is enforced

- **Database.** CHECKs hold the source / method pairs, the citation rule, the excerpt length, the
  goal / audience pairing, the persona state invariants (a pending persona has its approval; a
  confirmed one has a confirmer and a time; a stale one has a time), and RLS on every table.
  - The tenant-isolation suite covers schema `insight`, including the scheduler role's two-column
    grant.
- **Domain tests.** Unit and property tests (fast-check) cover the source rules, redaction refusal,
  finding strength, the lifecycle state machine, freshness, the health guard (Thai and English, with
  normalisation tricks) and attribution parity. Stryker mutates the domain.
- **Permissions.** Matrix tests cover every role × insight route. `insight.persona` is in the API's
  `moduleDecidedKinds`, so the generic approvals route cannot decide it.
- **MCP.** Tools check the same contract (closed lists, limits, the health guard) before calling
  the API. The `research_audiences` prompt states the D13 rules.

## Revisit triggers

- D15 is decided (licensed listening joins the closed list), or Pantip answers about automated
  access.
- A Basic Google Ads token arrives (Keyword Planner becomes usable), or the Trends API leaves alpha.
- A persona confirmed by a person is found to segment by health in words the list missed: add the
  terms, and consider a prompt-level eval.
- GA4 demographic dimensions are synced: extend the owned read model.
- Growth publishes per-item attribution: remove the duplicated rule.
