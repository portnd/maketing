# 0046. Brand research programs: market research as a brand-level stage every engine shares

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Founder (sole decision-maker; decided 2026-12-04), Claude
- **Related:** ACTION_PLAN §8.13, §8.15 (especially §8.15.2, §8.15.4, §8.15.9 and §8.15.10);
  ENGINEERING_STANDARDS §2, §4.1, §4.3, §5, §6; ADR
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0031](0031-onboarding-data-readiness.md),
  [0035](0035-research-sources-and-insight-model.md) (amended by this ADR: who owns the research
  artefacts), [0044](0044-web-launch-projects-and-research-foundation.md) (amended by this ADR:
  research leaves the launch project, the launch gates go).

## Context

ADR 0044 built the research artefacts (keyword universe, competitors and gaps, content
opportunities, GEO questions, observations and baselines, performance runs, Research Dossiers) as
part of a website launch: every row is keyed by `project_id` → `web.launch_projects`, and every
research call first finds the brand's launch project. A brand without a launch cannot record a
competitor (MCP `record_competitor` answered "this brand has no launch project yet").

The founder decided on 2026-12-04 that brand market research is an onboarding stage **every**
brand goes through, used by the content, ads and B2B engines as much as by a website launch. Insight
(evidence, findings, personas; ADR 0035) is already brand-level and stays as it is.

Forces:

- **One truth per brand.** Content, ads, B2B and the website must build on the same approved
  dossier, not on copies.
- **Deployed data.** Web 0 is in production with launch projects that may hold research rows, open
  gates and approved dossiers. The change must be backward compatible (expand → migrate →
  contract, ENGINEERING_STANDARDS §4.1) and keep every existing row.
- **Gates through approvals** (ADR 0044 §2) and audit/outbox for every change stay.
- **Personas** are already confirmed one by one in insight (`brand.profile.approve`), and the
  dossier check `personas_per_audience` already requires a confirmed persona for every targeted
  audience. A second, launch-level persona gate adds a queue entry and no guarantee.

## Decision

### 1. A `ResearchProgram` aggregate per brand, in `modules/web`

- **Where.** The aggregate lives in `modules/web` next to the artefacts it owns (not a new module):
  the artefact tables, their rules, the dossier and the PageSpeed worker stay where they are, so
  the move is a re-keying, not a second bounded context. Insight stays the brand-wide evidence
  store the artefacts cite.
- **State machine** (`domain/program.ts`, pure, property-tested like `stage.ts`):

  ```
  collecting ──submit (dossier passes, scope saved)──▶ submitted ──approve──▶ approved
       ▲                                                   │                   │
       └───────────────reject──────────────────────────────┘                   │
       └───────────────reopen (reason from the closed list)────────────────────┘
  ```

  - One gate, `research_approved`, open exactly while `submitted`, with its approval id.
  - Submitting stores the dossier exactly as assembled (with its SHA-256) as the next version for
    the program and freezes research; approval stores that version as the approved one; rejection
    and reopening send the program back to `collecting`, reopening clears the approval.
  - Reopen reasons are the launch's closed list (`brief_changed`, `new_evidence`,
    `quality_issue`, `persona_changed`, `client_request`).

- **Created automatically** (and audited, `web.research_program_created`) by the first research
  write, scope save or waiver; a concurrent first write waits for the insert and uses the same
  row. Reads before that answer an empty program (`program: null`), never 404, and never create it.
- **Research scope** (`domain/scope.ts`): the brief's fields (1–3 goals, one or two audiences with
  their D14 conversion, the current site or none, up to 10 constraints, the 28/90-day analytics
  baseline), saved as append-only versions on the program and validated with the same rules.
  Opportunity intent fit, sending a topic to content, and the dossier checks `scope_complete`
  (was `brief_complete`), `personas_per_audience` and `performance_baseline` read the scope.

### 2. One gate, decided in this module

- Approval kind `web.research.dossier_approved`, subject `research_program`, opened and decided
  through approvals' scoped unit of work in the program's transaction. It is in the API's
  `moduleDecidedKinds`, so the generic approvals route refuses it; `POST …/research/decide`
  decides it under `research.manage`.
- The launch-level gates `web.launch.research_approved` and `web.launch.personas_confirmed` are
  removed from the code. Their kinds stay module-decided (nothing can decide a leftover request),
  and migration 0032 cancels any still pending.

### 3. Launches consume approved research

- A launch keeps its intake (the brief keeps its columns; it no longer gates research) and its
  stage machine: after `approve_intake` it waits at `research` until the brand's program is
  approved; `start_strategy` then moves it straight to `strategy` and records the consumed
  `research_program_id` and `research_dossier_version` (foreign key to the dossier version).
- New code never enters `research_approved` or `personas_confirmed`; the stage values stay for
  existing rows, which may also start the strategy. Going back to `research` or `intake` drops the
  consumed version. Reopening the program does not touch launches that already consumed a
  version: each launch is built on what it consumed, and goes back on its own if needed.
- `STAGE_PROMPTS`: intake → `launch_intake`, research → `research_market_and_audience` (shown
  only while the program collects), every other open stage waits on a person.

### 4. Storage: migrations 0032–0045 (expand only)

- **0032** creates `web.research_programs` (one per brand; CHECKs for the stage list, gate ⇔
  approval, gate ⇔ `submitted`, scope before submit, dossier for submitted and approved; FORCE
  RLS, tenant policy, SELECT/INSERT/UPDATE) and `web.research_scopes` (versions, append-only,
  FORCE RLS, SELECT/INSERT). It backfills one program per launch project **with the launch's id**
  (stage `collecting` for intake/research, `approved` with the approved dossier version past
  research) and copies the briefs into scopes. Every research table gains nullable `program_id`
  (backfilled from `project_id` with the append-only and `updated_at` triggers switched off for the
  update), a foreign key to the program `NOT VALID`, and `project_id` loses NOT NULL. New code
  writes `program_id` and leaves `project_id` NULL. The launch gains `research_program_id` and
  `research_dossier_version` (backfilled for launches past research), the launch-level dossier
  foreign keys are dropped, and the "past research means an approved dossier" CHECK accepts either
  the consumed or the legacy version. Pending launch-level approvals are cancelled and the launch
  gate columns cleared.
- **0033–0043** build the program-scoped indexes concurrently, one per no-transaction file: unique
  `(tenant_id, program_id, query | host | title | question_key | version)`, one requested
  performance run per program, and lookup indexes starting with `tenant_id`.
- **0044–0045** validate the program foreign keys and CHECKs, then add and validate the dossier
  foreign keys that need the unique index of 0042 (program → submitted/approved dossier, launch →
  consumed dossier).
- **Not dropped** (a later contract migration, once no deployed code reads them): the research
  tables' `project_id` and their project-scoped unique constraints, the launch's gate and dossier
  columns, and the legacy CHECKs that mention them.
- **Runbook:** no research writes between running the migrations and deploying the app that ships
  this ADR; rows the previous app writes in that window would carry `project_id` only.

### 5. Interfaces

- **API** (`/v1/tenants/:t/brands/:b/research`): program view, scope, dossier, keywords,
  keyword-metrics, competitors and gaps, opportunities and send-to-content, GEO, observations,
  baseline, performance, runs, waiver, submit, decide and reopen. The research routes under
  `/launch` and the launch gate routes are removed (listed in the oasdiff allowlist); `/launch`
  keeps the project, intake, intake approval, reopen and strategy start.
- **Permissions** (same role spread as the launch permissions they replace for research, so
  nobody gains or loses access):

| Permission        | Roles                        | Why                                                                                      |
| ----------------- | ---------------------------- | ---------------------------------------------------------------------------------------- |
| `research.read`   | every role                   | Aggregates and public business information, as `insight.read` and `web.launch.read`.     |
| `research.write`  | `agency_owner`, `strategist` | They research the market: scope, artefacts, send-to-content, measurements and waivers.   |
| `research.manage` | `agency_owner`, `strategist` | Submit, decide and reopen; separate so the gate can narrow without touching who records. |

`web.launch.approve_client` is removed with the persona gate.

- **MCP.** The research tools keep their names, call `/research` and never require a launch;
  `get_research_program` and `save_research_scope` are added. `research_market_and_audience`
  starts with `get_research_program` (and `save_research_scope` when there is no scope) and stops
  while research is submitted or approved. Still no tool decides a gate.
- **Console.** A "วิจัยแบรนด์" tab per brand (stage, scope, progress, artefacts, dossier and its
  export, submit, decide, reopen); the launch tab keeps intake and stages and links to it.
- **Onboarding (ADR 0031).** Engine `research` with one automatic blocker,
  `research.dossier_approved`, derived at read time from the program through a
  `ResearchFactsSource` port the composition root implements over the web module's service.
- **Worker.** The performance-run event no longer requires `projectId` (old events still parse).
- **Eval.** `launch_research` does not depend on the program or scope shape; it is unchanged and
  its deterministic grader still runs in normal tests.

## Alternatives considered

### Keep research in the launch and create a "research-only" launch for every brand

- **Pros:** no migration; one aggregate.
- **Cons:** every brand would carry a website launch it may never have; content, ads and B2B would
  depend on the Web Engine's lifecycle and its gates.
- **Why not chosen:** it encodes the wrong ownership and keeps the coupling the founder removed.

### A new module (`research`) owning the artefacts

- **Pros:** the name matches the concept.
- **Cons:** the artefact tables, rules, dossier, collectors and PageSpeed worker would move module
  and schema, and the launch would reach across modules for the dossier it consumes. Several
  times the migration and code churn for the same behaviour.
- **Why not chosen:** a brand-scoped aggregate in `modules/web` gives the same ownership with a
  re-keying; a split can follow if research grows beyond web's artefacts (revisit trigger).

### Keep the launch-level `personas_confirmed` gate

- **Pros:** an explicit client sign-off per launch.
- **Cons:** the client already confirms each persona, and the dossier cannot be submitted without a
  confirmed persona for every scope audience; the second gate duplicates that check per launch.
- **Why not chosen:** one source of truth for persona confirmation (insight).

### Contract in the same change (drop `project_id` now)

- **Pros:** no legacy columns.
- **Cons:** the deployed app reads and writes them until the new app is deployed; dropping them
  breaks the running version.
- **Why not chosen:** ENGINEERING_STANDARDS §4.1 (expand → migrate → contract).

## Consequences

### Positive

- Any brand can be researched from day one, with or without a website; every engine reads the
  same approved dossier, and onboarding readiness shows whether it exists.
- Existing research rows, approved dossiers and launch progress are preserved 1:1.
- One gate instead of two; personas are confirmed in one place.

### Negative

- Legacy columns, constraints and stage values remain until the contract migration.
- A pending launch-level gate at migration time is cancelled; research must be resubmitted on the
  program (none expected: Web 0 shipped the day before).
- A short window between migration and deploy where research writes must not happen.
- The research route surface moves, so API clients other than ours must follow (none exist).

## How it is enforced

- **Database.** CHECKs on `research_programs` (stage, gate ⇔ approval ⇔ `submitted`, scope before
  submit, dossier when submitted/approved), foreign keys from every research row to its program and
  from the program and the launch to dossier versions, unique program-scoped indexes, append-only
  scopes, FORCE RLS; the isolation suite covers both new tables; a Testcontainers migration test
  seeds launches at 0031 and checks the backfill after migrating.
- **Domain tests.** Property tests for the program and launch state machines (database invariants,
  approval only through the gate with the submitted dossier, no legacy stage entered); unit tests
  for scope validation and every dossier check.
- **Integration and API tests.** The web module on PostgreSQL (program creation and races, the
  gate through approvals, research frozen while submitted, launches consuming approved research);
  route × role matrices for `/research` and `/launch`; the API end-to-end on PostgreSQL.
- **MCP, Console, onboarding.** Tool and prompt tests (no launch call, no deciding tool), handler
  and view tests, readiness derivation tests.

## Revisit triggers

- The contract migration: once the deployed app no longer reads `project_id`, drop the legacy
  columns, constraints and launch gate columns.
- Research needs artefacts that are not web's (for example ads creative research): consider a
  separate `research` module and schema.
- A client asks to sign off a launch's personas explicitly: add a client confirmation on the
  program, not on the launch.
