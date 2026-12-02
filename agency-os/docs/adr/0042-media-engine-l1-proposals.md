# 0042. Media Engine L1: guardrails, kill switch, a deterministic performance view and budget proposals a person approves and applies

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §4.4, §6 W10–W11, §8.8, §8.10, D7; ENGINEERING_STANDARDS §2, §3, §4,
  §5, §5.1, §6; ADR [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md), [0036](0036-b2b-pipeline.md),
  [0037](0037-content-engine.md), [0039](0039-client-portal.md).

## Context

ACTION_PLAN §8.8 wants every baht of ad budget where it returns most, with guardrails (a daily
cap, never above the total the client approved, a kill switch, every instruction audited) and a
Sentinel that must exist **before** the system may give ad platforms any instruction. D7 is still
open; its recommendation is to start at **L1 (recommend only)** and move to L3 within ±20% a day
only after four weeks of proof. §4.4's iron rule: every agent has a kill switch per client,
every action is audited and every spend has a cap.

What exists: the analytics warehouse holds Meta Ads results per campaign and day
(`analytics.meta_ads_daily`, read token only, ADR 0028). There is no `ads_management` token, no
budget read and no Sentinel. Since ADR 0030 all reasoning runs in Claude chat over MCP; the server
stores, checks and routes for approval.

So this first version can only **recommend**: the chat (or a person) proposes daily budget
changes with the numbers behind them; a person approves; a person changes the budget in Meta Ads
Manager and records that they did. The W10–W11 media work is therefore delivered as **proposals
only**.

## Decision

### 1. A module, `modules/media`, and a schema, `media` (migration 0025)

Nothing in the module calls an ad platform; it has no port that could.

- **`media.guardrails`** (one row per brand): the maximum change per campaign in one proposal
  (basis points of the current daily budget, 1–10,000, default 3,000 = 30%), how many days a
  submitted proposal stays valid (1–30, default 7), the campaign allow-list (at most 200 Meta
  campaign ids, checked by an immutable SQL function), whether a person has configured them, and
  the kill switch (state, reason, who and when).
- **`media.spend_caps`** (per brand and currency, at most 10): daily and monthly caps in whole
  minor units, `1 ≤ daily ≤ monthly ≤ 10¹²`.
- **`media.budget_proposals`**: status, window (7 or 28 days), the stored **performance snapshot**
  it cites, the projections per currency, the rationale (1–4,000 characters), submission (approval
  id, who, when, deadline), decision (approved/rejected, by, when, note), manual application (by,
  when, note) and expiry. CHECKs carry every invariant: a draft has no submission; pending has no
  decision; approved and applied mean an `approved` decision; applied means an application note;
  expired means `expired_at`; the deadline is after submission.
- **`media.budget_proposal_changes`**: one row per campaign (at most 50): the current daily budget
  **as a person read it in Ads Manager**, the proposed budget, the delta, the change in basis
  points (the numbers a change cites are the campaign's entry in the snapshot).
- FORCE RLS and `tenant_id` on every table, composite foreign keys keeping a proposal's changes
  and caps in the same brand, an index on every foreign key leading with `tenant_id`, UUIDv7 ids
  from the application, `timestamptz` throughout. The tenant-isolation suite covers the schema.

### 2. Guardrails and the kill switch

- Until a person saves the guardrails, **every proposal is refused** (`guardrails_not_configured`).
  A currency without a cap is refused (`no_spend_cap`): no cap means no spend, never "unlimited".
- Setting them needs `media.approve`: loosening a cap or the allow-list is approving more spend.
  Audited as `media.guardrails_updated` with every value.
- **Kill switch**: `active` or `stopped`, with a reason from a closed list (stop: overspend,
  performance_drop, tracking_broken, brand_safety, policy_or_compliance, billing_issue,
  client_request, other; resume: issue_resolved, client_request, other), who and when. Changing
  it is audited (`media.kill_switch_stopped` / `media.kill_switch_resumed`) and announced on the
  outbox. While it is stopped no proposal can be drafted, edited, submitted or approved
  (`kill_switch_stopped`); rejecting and marking applied (recording what was already done outside
  the system) stay possible.
- **The switch is a record in v1.** Agency OS has no write access to Meta, so stopping it does not
  pause a single ad. Every surface that offers it (the Console card, the Client Portal card and the
  API description) says so: **someone must also pause the campaigns in Meta Ads Manager** until
  write access (D7) and Sentinel exist.
- The guardrails row is the lock that orders everything: changing the settings or the switch takes
  it `FOR UPDATE`; every proposal step reads it `FOR SHARE` in its own transaction, so a stop
  cannot interleave with an approval.

### 3. The performance view is deterministic

- Source: the analytics module's Meta Ads report (its public service, never its tables), per
  campaign and day, for the window ending **yesterday in Bangkok** (7 or 28 days) and the window
  before it, plus the budget month so far.
- Metrics: spend, leads, purchases and purchase value are exact integer sums; CPL = spend ÷ leads
  in minor units (null without leads); ROAS = purchase value ÷ spend in basis points
  (10,000 = 1.00×, null without spend); trend = (this − previous) ÷ previous in basis points
  (null without a base); CPL and ROAS trends come from the exact ratios, not the rounded ones.
- **Rounding: computed on BigInt and rounded once, half away from zero** (2.5 → 3, −2.5 → −3), the
  rule a person checking by hand expects, symmetric for falling trends. Ratios are capped at
  ±10⁹ basis points so every figure stays a safe integer. Property tests (fast-check) cover the
  division helpers, sums, ratios, trends and caps.
- A report that hit its row cap marks the view incomplete, and no proposal may rest on it
  (`performance_incomplete`).

### 4. Budget proposals

- A proposal lists per campaign the current daily budget (entered by a person: v1 cannot read
  budgets), the proposed budget and the delta, with a rationale, and **stores the view it cites**,
  so the numbers an approver saw are kept with the decision.
- Flow: `draft → pending_approval → approved | rejected`, then `approved → applied_manually`;
  `pending_approval | approved → expired` at the deadline (submission + the guardrails' validity).
  Expiry is evaluated on every read and write (a due proposal is shown and filtered as expired,
  and written as such by the next step), so no scheduler is needed.
- **Domain refusals**, all listed at once so the person or the chat can fix them together:
  the kill switch, unconfigured guardrails, an incomplete or oversized view, more than 50
  campaigns, a campaign outside the allow-list, missing from the view or in two currencies, a
  change above the maximum change (`|proposed − current| × 10,000 > maxChangeBp × current`,
  compared exactly in integers), a currency without a cap, and a projected daily or monthly spend
  above its cap. Projected daily = the proposed budgets + the average daily spend (rounded up) of
  the brand's other campaigns in that currency; projected month = month-to-date spend + projected
  daily × the days left. Property tests cover the maximum change and the caps.
- Checked when drafted, edited, submitted and approved (the guardrails may have changed since).
  `POST …/proposals/preview` returns the same assessment without saving.
- **Approvals**: submitting opens a `media.budget_proposal` approval request in the proposal's
  own transaction (`createScopedApprovalsUnitOfWork`, as ADR 0036/0037/0038), expiring with the
  proposal. The kind is **module-decided** (`moduleDecidedKinds`): the generic decision route
  refuses it, and approving or rejecting goes through the media routes under `media.approve`,
  deciding the approval request and the proposal together.
- Audit metadata and outbox events (`media.proposal_submitted`, `…_approved`, `…_rejected`,
  `…_applied`, `…_expired`, `media.guardrails_updated`, `media.kill_switch_*`) carry **ids
  only**; audit details carry budgets per campaign id, never the rationale or notes.

### 5. Permissions

- `media.read`: every role. Aggregated ad numbers and the switch state, no personal data (as
  `analytics.read`).
- `media.write`: drafts, edits, deletes and submits: `agency_owner`, `strategist`, `performance`,
  `client_admin`, the people who plan the account's media.
- `media.approve`: approves, rejects, marks applied and sets the guardrails. Money, so the
  narrowest set: `agency_owner`, `performance` (runs the ad accounts) and `client_admin` (whose
  money it is). Not `strategist`, who would otherwise approve their own plan; not
  `client_approver`, whose content sign-off is not budget authority.
- `media.kill`: `agency_owner`, `performance`, `client_admin`. The client must always be able to
  stop its own ads, and those who run them must be able to stop them at once.
- Matrix tests cover every role × route; `/v1/me` reports the new permissions (an
  `x-extensible-enum`, so older clients keep working).

### 6. Surfaces

- **API** under `/v1/tenants/:t/brands/:b/media/...`: `guardrails` (get, put), `kill-switch`
  (put), `performance?window=7|28`, `proposals` (list with cursor and status filter, create),
  `proposals/preview`, `proposals/:id` (get with the snapshot, put a draft, delete a draft),
  `…/submit`, `…/approve`, `…/reject`, `…/mark-applied`. 409 on a domain refusal.
- **Console** (Thai), brand → "โฆษณา": the performance table (7/28 days, per campaign and per
  currency), the kill-switch card with in-page confirmation (no `confirm()`) and the Ads Manager
  note, the proposals with the numbers they cite and approve, reject and mark-applied actions, and
  the guardrails form (money typed in baht and converted to minor units with exact string
  arithmetic). The approvals queue links `media.budget_proposal` requests to the proposal page.
- **Client Portal**: the kill-switch card on the brand's home for holders of `media.kill`, with
  the same confirmation and note; other readers see the card only while the ads are stopped.
- **MCP**: `get_media_performance`, `get_media_guardrails`, `draft_budget_proposal` (checked with
  the preview first and refused, with every broken rule named and nothing saved, on a guardrail
  breach or a stopped switch) and `submit_budget_proposal`; prompt `propose_budget_changes` (stop
  at a stopped switch or missing guardrails, ask the user for current budgets, never guess them,
  cite the numbers, never work around a guardrail). **Approving, marking applied, the guardrails
  and the kill switch are not in MCP**: they stay with a person.

## Alternatives considered

### Write budgets to Meta now behind the approval

- **Pros:** the approved change happens without a person copying it into Ads Manager.
- **Cons:** needs an `ads_management` token (D7 undecided), Sentinel first (§8.8), idempotent
  Temporal activities and a reconciliation of what Meta actually applied.
- **Why not chosen:** L1 is what D7 recommends and what the plan's prerequisites allow; the data
  model (approved → applied) already leaves room for an automated apply.

### Compute the view with floating point, or let the chat compute it

- **Pros:** less code.
- **Cons:** money in floats breaks ENGINEERING_STANDARDS §3; numbers a model computes differ
  between runs and cannot be audited.
- **Why not chosen:** a stored, integer, reproducible snapshot is what an approver must be able to
  check.

### Read current budgets from analytics spend

- **Pros:** no typing.
- **Cons:** spend is not budget (delivery under-spends, lifetime budgets, learning phases); a cap
  checked against a guess is no cap.
- **Why not chosen:** a person enters the current budget until budgets are read from the API.

## Consequences

### Positive

- Every proposed budget change is bounded by caps the client set, cites stored numbers and has a
  person's approval and a person's record of applying it.
- The kill switch exists per brand for the client and the team, audited, before any write access.
- No server-side model cost; every figure is reproducible.

### Negative

- Applying is manual, and the kill switch does not pause anything by itself: people must act in
  Ads Manager, and the system cannot verify they did.
- Current budgets are typed in, so a wrong figure makes a wrong delta (the approver sees both).
- Budget proposals are decided in the Ops Console only; the Client Portal offers the kill switch
  but not budget approvals yet.

## Open items

- **Meta write access (D7)**: an `ads_management` credential in the vault, applying an approved
  proposal through an idempotent Temporal activity, and the kill switch pausing campaigns.
- **Google Ads**: connector and the same proposals for its campaigns.
- **Automatic budget reads**: read current daily budgets from the Marketing API instead of a
  person typing them.
- **Sentinel** (§8.8): hourly checks (spend pace, CPA jumps, Pixel/CAPI silence, rejected ads,
  creative fatigue) with LINE alerts; required before any write access.
- Budget-proposal approvals in the Client Portal for `client_admin`.
