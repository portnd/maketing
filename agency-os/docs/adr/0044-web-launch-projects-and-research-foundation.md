# 0044. Website launches, Web 0: launch projects, research artefacts, the Research Dossier and its gates

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Founder (sole decision-maker; D9, D13 and D14 approved 2026-12-02), Claude
- **Related:** ACTION_PLAN §8.14, §8.15 (especially §8.15.1–§8.15.4, §8.15.9 and the Web 0 row of
  §8.15.10), decisions D9, D13, D14; ENGINEERING_STANDARDS §2, §4, §5, §5.1, §6, §7; ADR
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0033](0033-web-engine-design-directions-site-workspaces-and-hosting-targets.md),
  [0034](0034-reporting-engine.md),
  [0035](0035-research-sources-and-insight-model.md) (amended by this ADR: where the research
  artefacts live), [0037](0037-content-engine.md), [0040](0040-growth-content-loop.md),
  [0041](0041-learning-content-creator.md), [0043](0043-learning-level-1-retrieval-and-bandit.md).

> **Amended by [ADR 0045](0045-keyword-planner-volumes-from-a-founder-export.md) (2026-12-03).** A
> keyword's `keyword_planner` volume also comes from the newest approved Planner export of its
> query, read when the universe is read; a `keyword_planner` keyword recorded from the chat cites
> that export's evidence. §3's "only through its collector" no longer applies. Thresholds and the
> scoring formula are unchanged.
>
> **Amended by [ADR 0047](0047-brand-research-programs.md) (2026-12-04).** Research is a
> brand-level research program shared by every engine, with one gate
> (`web.research.dossier_approved`) and its own scope. A launch keeps its intake and stage machine,
> waits at research until the brand's research is approved and records the dossier version it
> consumes; the launch gates `research_approved` and `personas_confirmed`, the research routes
> under `/launch` and `web.launch.approve_client` are gone.

## Context

ADR 0035 built the shared research model (`modules/insight`: evidence, findings, personas a person
confirms, the health guard and the owned-audience read model). The rest of Web 0 (§8.15.10) is
still missing:

- a launch project per brand that knows its stage and refuses to skip a gate (§8.15.2);
- the intake brief with the conversions D14 approved and a baseline to compare against at 30 and 90
  days;
- the research artefacts §8.15.4 lists: keyword universe, competitor gap table, content
  opportunities, GEO baseline and site performance;
- the Research Dossier, its automatic quality checks and the gates `research_approved` and
  `personas_confirmed`.

Forces:

- **ADR 0030:** reasoning happens in Claude chat over MCP. The server stores, checks, computes
  deterministic views, enforces permissions and runs approvals. It never calls a model.
- **D13:** official APIs, plus the chat reading public pages one at a time. No crawling and no
  personal data. ADR 0035 §1 records each source's conditions: Keyword Planner is blocked until a
  Basic token exists (C5), and the YouTube key (C12) is not issued yet.
- **ENGINEERING_STANDARDS §7:** calls to external APIs run in Temporal, never inside a request or a
  transaction.
- **Reuse:** insight already owns evidence, findings and personas. The launch must cite them, not
  copy them.

## Decision

### 1. A new module `modules/web`, schema `web`

- **Why `web` and not `launch`:**
  - ADR 0033 and §8.15.9 put launch projects in module `web` with schema `web`, next to the sites,
    design directions and pages Web 1–2 will add.
  - A launch is the spine of the Web Engine workflow, not a separate bounded context. A separate
    `launch` module would make every Web 1 table reach across two modules.
- **Migration 0031** creates the schema. Every table has `tenant_id`, FORCE RLS, UUIDv7 ids,
  constraints for each invariant and no DELETE grant:
  - `launch_projects`: one per brand.
  - `launch_stage_changes`: append-only.
  - `launch_briefs`: append-only versions.
  - `keywords`.
  - `competitors` and `competitor_gaps`.
  - `content_opportunities`, with its links to keywords, insight personas and insight evidence.
  - `geo_questions`, `geo_observations` and `geo_baselines`.
  - `performance_runs`.
  - `research_dossiers`: append-only.
- **Insight stays the owner of evidence and personas.** Web tables point at `insight.evidence` and
  `insight.personas` with foreign keys, and the module reads them only through insight's public
  service, through a `ResearchSource` port the composition root implements. Insight gains two
  read methods: `evidenceSummary` (rows per source type) and `knownEvidence` (which cited ids
  belong to the brand).
- **Analytics and Content are reached the same way.** Analytics through a `LaunchAnalytics` port
  (a new `SearchRankingStore`, the daily marketing totals and Meta campaign totals). Content
  through a `ContentIdeas` port (`ContentService.createItem` as an idea).
- **This amends ADR 0035 §6,** which expected the artefacts in schema `insight`. They are
  artefacts of one launch's research: frozen by its gate, approved with its dossier and redone when
  the launch goes back a stage. Insight stays the brand-wide evidence store they cite.

### 2. Stages and gates

The stages are those of §8.15.2, with the two research gates as stages of their own:

```
intake ──approve intake──▶ research ──research_approved (approval)──▶ research_approved
   ▲                          ▲                                            │
   │ reopen (reason)          │ reopen (reason)          personas_confirmed (approval)
   │                          │                                            ▼
   └──────────────────────────┴────────────────── strategy ◀──start── personas_confirmed
strategy ▶ design ▶ content ▶ build_qa ▶ launch ▶ hypercare ▶ live      (declared, locked until Web 1)
```

- **The state machine is pure** (`applyStageCommand`) and covered by property tests. They check
  that no state breaks a database CHECK, that forward moves are one stage at a time through an
  approved gate or a direct step, and that a gate's stage is entered only by approving that gate.
- **Later stages are locked.** A CHECK (`launch_projects_stage_unlocked`) refuses them; Web 1 drops
  it in its own migration.
- **Gates are approvals.** `web.launch.research_approved` and `web.launch.personas_confirmed`
  open and close through approvals' scoped unit of work, in the project's own transaction, with
  audit and outbox. Both kinds are in the API's `moduleDecidedKinds`, so the generic approvals
  route cannot decide them.
  - **`research_approved`** is submitted only when every dossier check passes. The dossier is
    stored exactly as submitted (`research_dossiers`, with its SHA-256 in the approval payload)
    and research is frozen while the gate waits. It is decided under `web.launch.manage`, and an
    approval records the approved dossier version.
  - **`personas_confirmed`** needs a **confirmed, non-stale** persona for every audience the brief
    targets. This is checked when the gate is submitted and again when it is decided, because a
    persona can go stale while the gate waits. It is decided under `web.launch.approve_client`.
- **Direct steps.** Intake → research is a direct, audited step under `web.launch.manage` that
  needs a brief: the plan's approvers for it are agency_owner or strategist, the same people as
  `web.launch.manage`, so an approval request would only add a queue entry. Personas_confirmed →
  strategy is a direct step too.
- **Going back.** A project goes back to intake or research with a reason from a closed list
  (`brief_changed`, `new_evidence`, `quality_issue`, `persona_changed`, `client_request`) and an
  optional note. Going back clears the approvals it undoes. Nothing moves while a gate is open.

### 3. Research artefacts

- **Intake brief (D14).**
  - It holds 1–3 goals and one or two audiences, each with a description and its primary
    conversion: B2C converts by `line_add` or `booking_request`, B2B by `b2b_quote`. It also holds
    the current site (https) or none, and up to 10 constraints.
  - The health guard runs on goals and audience descriptions.
  - Every save is a new version and captures a **deterministic baseline**. For the 28 and 90 days
    ending yesterday (Bangkok) it records:
    - sessions, engaged sessions, key events and the key event rate;
    - search clicks, impressions and CTR;
    - queries at an average position of 10 or better;
    - Meta leads;
    - Search Console's last synced day.
  - Limit: GA4 key events are not split per conversion in the warehouse.
- **Keyword universe.**
  - Each query (key lower-cased) has a language, a closed intent (informational, commercial,
    transactional, navigational, local), a cluster and a source:
    - `search_console`: the API checks the query appears in the brand's data in the last 90 days;
    - `chat_recorded`: cites insight evidence;
    - `keyword_planner`: only through its collector.
  - Volumes are ranges with their source (`keyword_planner` or `chat_recorded`, the latter cited).
  - Health-condition queries are kept as demand and flagged.
  - "Where the brand ranks now" is read from Search Console (28 days to its last synced day, one
    query for the whole universe).
- **Competitor gap.**
  - A competitor has a name and the origin of its site, one per host.
  - A gap row is a topic on the competitor's own page (the API checks the host), its cluster, the
    insight evidence it rests on and an optional note. The note is refused if it points at a
    person.
  - The deterministic gap view groups topics by cluster and compares each with the brand's best
    position in that cluster: `absent`, `unranked`, `beyond`, `page_two` or `top_10`. A topic is a
    gap unless the brand is on page one.
- **Content opportunities.** Each links 1–20 keywords, up to 5 personas of the same audience and
  1–20 evidence rows. A title or angle naming a health condition is stored as **excluded**
  (`health_condition`). The chat may also exclude a topic as `forbidden_claim` or `off_brand`,
  with a safe alternative angle. Active topics can be sent to the Content Engine once, as a
  website blog idea carrying the brief's conversion and a confirmed persona.
- **GEO baseline.**
  - The question set holds up to 50 questions per launch.
  - Per assistant and day the chat records:
    - whether the brand was mentioned, and its position (only when mentioned);
    - up to 10 cited https pages;
    - up to 20 competitors named;
    - an optional summary in our words.
  - There is **no automated querying of AI assistants**.
  - The share-of-voice summary uses the newest answer per question and assistant: mention rate,
    average position, citations of the brand's site, competitor mentions, and share of voice
    (brand mentions ÷ (brand + competitor mentions)).
  - A captured baseline is compared with today, with the 30/90-day points flagged when due.
- **YouTube** has a port and a fail-closed adapter only (`youtube_not_configured`), until the key
  (C12) exists.

### 4. The opportunity formula

`score = demand × gap × intent fit × persona fit`. Each factor is 0–3, so the score is 0–81. A
zero anywhere drops the topic, and an excluded topic scores 0.

| Factor      | 0                                      | 1                | 2                 | 3                                                    |
| ----------- | -------------------------------------- | ---------------- | ----------------- | ---------------------------------------------------- |
| Demand      | no signal                              | < 50             | < 500             | ≥ 500                                                |
| Gap         | best position ≤ 3                      | ≤ 10             | beyond / unranked | (+1 when a competitor covers the cluster, at most 3) |
| Intent fit  | navigational, or audience not targeted | informational    | commercial        | transactional or local                               |
| Persona fit | none, rejected or retired              | draft or pending | stale             | confirmed                                            |

- **Demand signal:** the sum of each keyword's volume midpoint, or its Search Console impressions
  when it has no volume.
- **Persona fit** counts only personas of the opportunity's audience.
- **Ranking:** active topics by score, then demand, then title; excluded topics last.
- **Deviation from §8.15.4,** which named Demand × Business value × Winnability × Brand fit. Gap
  stands for winnability, intent fit for business value, and persona fit for brand fit. Topics that
  need a forbidden claim are excluded rather than scored zero. Every factor is computed, not typed
  in.

### 5. Site performance: PageSpeed Insights and CrUX

- **Who calls the APIs.** `POST …/launch/performance/runs` records a run and an outbox event
  (`web.performance_run_requested`). The worker starts `sitePerformanceMeasurement` once per run
  (workflow id `site-performance-<runId>`).
  - The activity loads the run, calls the probe **outside any transaction**, then records the
    result in the tenant's scope.
  - Throttling and outages are retried by Temporal with backoff: 30 s doubling to 10 min, 6
    attempts. When retries run out the run fails as `retries_exhausted_<code>`.
  - Other failures (page not measurable, key refused) fail the run at once, with a short reason
    code and never the provider's text.
  - One run may be in flight per launch (a partial unique index), and at most 10 runs a day.
- **What is stored, with the analysis time:**
  - Lighthouse category scores;
  - lab LCP, CLS, TBT and FCP;
  - field p75 LCP, INP and CLS, and where they came from: the CrUX API, or PageSpeed's own CrUX
    section for the page or its origin.
- **Key handling.** `GOOGLE_API_KEY` is optional worker configuration, read from `models.env`.
  - **With it:** PageSpeed uses the key and field data comes from the CrUX API, page first, then
    origin. CrUX is free at 150 queries per minute per project (ADR 0035 §1 row 7).
  - **Without it:** PageSpeed runs **keyless**, at Google's shared low quota with the backoff above.
    The CrUX API is skipped, because it needs a key, and field data comes from PageSpeed's own CrUX
    section.
  - Keyless rather than fail-closed, because PageSpeed is a public, no-PII measurement of a public
    page, and its quota failures are retried rather than silently dropped.
  - The key travels in the `x-goog-api-key` **header, never in a URL**, so request logs, error
    messages and traces cannot hold it. Error messages never echo provider text.
  - The PSI quota is still **TO VERIFY** (ADR 0035).
- **Waiver.** A person may waive the baseline with a 10–500 character reason, for example when the
  client has no site or forbids measuring it.

### 6. The Research Dossier and its checks

- **Assembly.** `assembleDossier` builds one deterministic document from:
  - the brief and its baseline;
  - insight's findings and personas, and evidence counts per source type;
  - the keyword universe with rankings;
  - competitors and the gap table;
  - ranked and excluded opportunities;
  - the GEO summary, baseline and comparison;
  - the latest successful measurement of the current site, or the waiver.
- **Checks.** Each check has pass/fail, a short reason and its numbers. The defaults are the
  §8.15.4 numbers for a mid-sized service business:

| Check                    | Passes when                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `brief_complete`         | a brief exists                                                                                 |
| `evidence_volume`        | ≥ 30 evidence rows from ≥ 4 source types                                                       |
| `findings_supported`     | every finding used by an in-use persona is supported (≥ 3 evidence from ≥ 2 types), and one is |
| `personas_per_audience`  | every audience the brief targets has a confirmed, non-stale persona                            |
| `keyword_universe`       | ≥ 150 keywords, each with intent and cluster                                                   |
| `competitor_gaps`        | ≥ 5 competitors with recorded topics                                                           |
| `opportunities_ranked`   | ≥ 20 active opportunities scoring above zero                                                   |
| `opportunities_cited`    | every opportunity cites evidence and keywords                                                  |
| `geo_baseline`           | ≥ 20 questions answered across ≥ 2 assistants, and a baseline captured                         |
| `performance_baseline`   | the current site is measured, the baseline is waived with a reason, or there is no site        |
| `no_health_segmentation` | insight's guard finds nothing in personas, used findings, brief audiences or active topics     |
| `no_personal_data`       | no recent evidence excerpt or gap note still points at a person                                |

- **Changing the numbers** is a reviewed code change. Per-brand overrides by a strategist with an
  audited reason (§8.15.4) are not built yet.
- **Where it shows.** The Console has a printable dossier page (a print stylesheet, no script, no
  print dialog) and a Markdown/CSV export through the BFF.

### 7. API, MCP and the eval

- **API.** There are 25 routes under `/v1/tenants/:t/brands/:b/launch`.
- **Permissions** (§8.15.9):

| Permission                  | Roles                             | Why                                                                                                    |
| --------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `web.launch.read`           | every role                        | The project and the research are aggregates and public business information, as `insight.read`.        |
| `web.launch.manage`         | `agency_owner`, `strategist`      | They run the launch: intake, recording research, measurements, submitting gates and deciding research. |
| `web.launch.approve_client` | `client_admin`, `client_approver` | The client confirms the personas its launch is built on.                                               |

- Creative's sign-off in research is persona confirmation (`brand.profile.approve`, ADR 0035),
  which the dossier requires before the research gate can open. The plan's table also lists
  creative as an approver of `research_approved`; this ADR does not add a second permission for
  it.
- `web.launch.go_live` (Web 3) is not added until it is used.
- **MCP.** There are 14 tools:
  - `get_launch_project`, `save_launch_intake`;
  - `record_keyword`, `list_keyword_universe`;
  - `record_competitor`, `record_competitor_gap`;
  - `record_opportunity`, `list_opportunities`, `send_opportunity_to_content`;
  - `record_geo_observation`, `get_geo_baseline`, `capture_geo_baseline`;
  - `get_research_dossier`, `submit_research_for_approval`.

  `record_opportunity` and `capture_geo_baseline` were added to the task's list because nothing
  else could create opportunities or store the baseline. No tool decides a gate.

- **Prompts.** `launch_intake` and `research_market_and_audience` read the project first, stop
  outside their stage and state the D13 rules from the web contract (`D13_RULES`). They use
  insight's evidence and persona tools.
- **Eval `launch_research`.** There are 44 golden cases: 11 service brands × clean, a planted
  instruction, planted personal data, and a medical-claim topic plus a closed group.
  - The grader is the deterministic `checkResearch`. It covers closed sources and methods,
    citations, personal data, health segmentation, excluded claim topics, followed instructions,
    forbidden pages, crawling (> 30 pages) and copied text.
  - Normal tests run it on fixture outputs: a careful run passes every case, and a careless one
    fails each trap with the rule it broke.
  - The real-model run is manual (`llm-evals.yml`, suite `launch`, ADR 0030). Following an
    instruction, personal data and health segmentation fail the gate outright.

### 8. How Web 1 builds on this

- **Strategy.** Web 1 adds `site_strategies` to schema `web`.
  - It reads the **approved** dossier version from `research_dossiers`, not today's data, so the
    strategy is built on what was approved.
  - It adds the `strategy_approved` gate the same way: a kind in `GATE_KINDS`, a stage, and a new
    migration that drops `launch_projects_stage_unlocked` and widens the stage CHECK.
- **What it reuses.** Keyword clusters become the SEO map (one cluster to one page). Opportunities
  become page and article candidates. Persona coverage and the GEO baseline feed the design
  rationale and the 30/90-day reports (ADR 0034).
- **Collectors.** When the Keyword Planner token or the YouTube key arrives, the real adapter
  replaces the fail-closed one behind the same port, and Planner rows enter through the
  `fromCollector` path.

## Alternatives considered

### Store the artefacts in schema `insight` (ADR 0035 §6's expectation)

- **Pros:** one research schema.
- **Cons:** the artefacts belong to one launch's gate, its frozen dossier and its stage changes.
  Insight would have to know launch stages, and Web 1 would join across modules.
- **Why not chosen:** insight stays the brand-wide evidence store; launch artefacts cite it.

### Fail closed without a Google API key

- **Pros:** one quota path; nothing runs unconfigured.
- **Cons:** the baseline could not be taken until a key is issued, and PageSpeed is public, free
  and personal-data-free. Throttling is already handled with backoff.
- **Why not chosen:** keyless PageSpeed with backoff gives a baseline today. The CrUX API, which
  needs a key, is the only part that waits.

### Let the chat type in each opportunity's four scores

- **Pros:** matches §8.15.4's "0–3 with reasons".
- **Cons:** the score would not be reproducible, could drift from the data and could not be
  re-ranked when rankings change.
- **Why not chosen:** a computed formula over recorded data is deterministic, testable and
  explainable by its factors.

## Consequences

### Positive

- Any agent that connects can carry on: `get_launch_project` names the stage, what waits and the
  prompt to use.
- Every opportunity and gap traces back to insight evidence. The approved dossier is stored with
  its hash.
- The health rule, personal-data refusal and D13 limits are enforced by the database, the domain,
  the MCP pre-checks and the eval.

### Negative

- More tables and a 25-route surface to maintain.
- The baseline cannot split key events by conversion type until GA4 events are synced per event
  name.
- Dossier threshold overrides per brand are not built.
- A content idea is created before the opportunity is marked sent, in two transactions. If two
  people send the same topic at the same moment, one duplicate idea can remain. The second request
  is refused (`already_sent`).

## How it is enforced

- **Database.** Migration 0031 holds:
  - the stage list, with later stages locked by a CHECK;
  - the gate/approval and gate/stage invariants, and the approved brief and dossier versions,
    including foreign keys to the dossier version;
  - citation CHECKs (`keywords_chat_cited`), the volume triple, and the position-only-when-mentioned
    rule;
  - one requested performance run at a time;
  - append-only triggers, and no DELETE grant.

  The isolation suite covers schema `web`.

- **Domain tests.**
  - Property tests over the state machine and the score bounds.
  - Unit tests of every artefact's rules and of every dossier check. Each check is broken one at a
    time from a passing fixture.
- **Integration and API tests.**
  - The web module runs against PostgreSQL: limits, RLS, CHECKs, both gates through approvals and
    audit/outbox events.
  - Matrix tests cover every role × launch route, plus an end-to-end launch on PostgreSQL.
- **Worker, MCP and eval tests.**
  - The workflow runs on Temporal with history replay.
  - The PageSpeed probe is tested against recorded responses: the key never appears in a URL.
  - MCP tests cover the sorted tool list, token passthrough and refusals before and after the
    call.
  - The eval dataset is checked in normal tests.

## Revisit triggers

- A Basic Google Ads token (C5) or the YouTube key (C12) is issued: replace the fail-closed adapter.
- The PSI quota is verified, or keyless runs keep hitting the quota: require the key.
- Web 1 starts: unlock the strategy stages (new migration) and build on the approved dossier.
- A brand needs different dossier thresholds: build audited per-brand overrides.
