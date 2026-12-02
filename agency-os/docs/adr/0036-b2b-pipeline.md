# 0036. B2B Pipeline v1: records and rules in Agency OS, drafting in chat, approval by a person, sending by a person

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §3 (client #1 sells corporate workshops), §3.3, §4.4, §6 W10–W11,
  §8.7; ENGINEERING_STANDARDS §2, §3, §4, §5, §5.1, §6; ADR
  [0002](0002-modular-monolith-hexagonal-bounded-contexts.md),
  [0029](0029-mcp-connector-read-only-over-the-api.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0031](0031-onboarding-data-readiness.md). Extends the approvals module (Sprint 2).

## Context

Client #1 sells corporate sound-healing workshops to HR and wellbeing leads (§3.1). The plan
asks for a pipeline engine (§8.7): an ICP, account research, outreach that a person approves
before every send, proposals and quotes from Brand Brain offers, a CRM and a revenue forecast.
The compliance line in §3.3 and §8.7 applies: B2B contact data is personal data under the PDPA,
its source must be recorded, people must be able to opt out, and platforms whose terms forbid
scraping (LinkedIn) are never a source.

Since ADR 0030 the reasoning happens in Claude chat over MCP; Agency OS stores, validates,
authorizes and lets people approve. The founder has paused PDPA-specific features (consent and
erasure workflows), but the source and an opt-out are what make outreach lawful at all, so they
are in scope.

## Decision

### 1. A module, `modules/pipeline`, with a pure domain

- **ICP and pipeline settings** per brand (`pipeline.brand_settings`): target industries,
  company size bands (closed list `1_10` … `5001_plus`), regions, roles to reach, notes, and the
  win probability of each open stage. Lists are trimmed and deduplicated, at most 20 entries of
  100 characters.
- **Accounts:** name (unique per brand, case-insensitive), https website, industry, size band,
  region, fit score 0–100 **with** a reason (a number nobody can explain is not a score; enforced
  together by a CHECK), status (`prospect`, `researching`, `engaged`, `customer`,
  `disqualified`) and **source** from a closed list: `referral`, `inbound`, `event`,
  `public_website`, `linkedin_manual` (looked up by a person, never scraped), `other` (needs a
  note).
- **Contacts** at an account: name, role, business email (lower-cased, unique per account) and
  phone, source, and `opted_out` + `opted_out_at`.
- **Deals:** account, title, offer (free text, and optionally the exact name of an offer in the
  approved Brand Profile, checked through a port when set), value in integer minor units +
  currency (fixed after creation), stage, expected close date, lost reason (closed list) and note.
- **Outreach drafts** and **proposals** with the approval lifecycle in §4.

### 2. The deal stage machine

```
lead → contacted → proposal_sent → negotiating
  ↘        ↘ (back to lead)   ↘ won   ↘ won, ↘ (back to proposal_sent)
   lost      lost              lost     lost
```

- Forward one step, or out to `lost` (with a reason) from any open stage.
- Two moves back exist because they happen: a prospect goes quiet before any proposal
  (`contacted → lead`), and a proposal is revised during negotiation
  (`negotiating → proposal_sent`).
- `won` is reachable only from `proposal_sent` or `negotiating`: every won deal had a proposal
  (property-tested over random walks). `won` and `lost` are terminal; a lost deal that comes back
  is a new deal, so history stays honest.
- The same table is enforced by a database trigger (`deals_stage_transition`), which also
  freezes closed deals and a deal's account and currency.
- Every stage change is audited and emits `pipeline.deal_stage_changed` through the outbox,
  with ids and stages only.

### 3. Forecast and money

- **Probabilities:** defaults lead 10%, contacted 20%, proposal sent 50%, negotiating 70%
  (won 100%, lost 0%), configurable per brand; whole percents that never fall from one stage to
  the next (domain and CHECK).
- **Forecast (pure function):** per currency (never added across currencies), an open deal counts
  in the month of its expected close date at value × probability; a past date counts in the
  current month (the deal is still open, and an overdue month would hide it); undated deals are
  "unscheduled". Each bucket is Σ(value × probability) / 100 **rounded down once**, so it never
  overstates the pipeline, grows with every value, and the parts always add up to the total
  shown. Won to date: deals won since 1 January, Bangkok time, at full value.
- **Proposal totals (domain, integer arithmetic with BigInt):**
  - line total = quantity × unit price; subtotal = Σ lines;
  - the discount is applied **before** VAT (as on a Thai tax invoice) and never exceeds the
    subtotal, so a total is never negative;
  - VAT = taxable × rate / 10,000, **rounded half up to the satang**, on the whole taxable
    amount, never per line; the rate is stored in basis points (Thai 7% = 700 by default, 0 for a
    seller not registered for VAT, at most 3,000);
  - total = taxable + VAT. Property tests: totals = Σ lines − discount + VAT, never negative,
    VAT within half a satang of exact, a larger discount never raises the total. A CHECK
    enforces `total = subtotal − discount + VAT` and each line's total.
- **Bounds:** any one amount is at most 10¹² minor units (10,000 million baht), which keeps
  every product inside JavaScript's safe integers.

### 4. Approval: the approvals module, inside the pipeline's transaction

- **Lifecycle** for outreach drafts and proposals: `draft → pending_approval →
approved | rejected → sent` (proposals then `accepted | declined`). Nothing is ever sent by the
  system: a person sends it outside Agency OS and marks it sent. A rejected item stays as a
  record; the next attempt is a new draft.
- **Submitting** opens a request in the approvals module (kinds `pipeline.outreach` and
  `pipeline.proposal`). **Deciding** happens on the pipeline's own route under
  `pipeline.approve`, and records the decision in the approvals request too.
- **One transaction.** The approvals module gains `createScopedApprovalsUnitOfWork`: its service
  runs inside a transaction the pipeline already opened, so the draft's status, the approval
  request, both modules' audit events and the outbox events commit or roll back together. The
  pipeline module does not import approvals: its `ApprovalGateway` port is bound to the
  transaction by the API composition root.
- **No second way in.** The approvals service gains `moduleDecidedKinds`: the generic
  `/approvals/{id}/decision` route refuses pipeline kinds (409), because it checks
  `approval.decide`, not `pipeline.approve`, and would leave the draft behind. A module deciding
  its own request names the kind; a request of another kind is then `NOT_FOUND`. The Console's
  approval queue links pipeline items to their page instead of showing a decision form.
- **Payload:** ids, channel, currency and total only; no contact data and no message text (the
  record is the one place to read, and later to erase, them).
- **Self-approval is allowed** in v1: the team is small and the founder must be able to approve a
  draft the chat wrote under his token. What the approval guarantees is that a person read it in
  the Console; the MCP server has no approve tool.
- **Pipeline approvals do not expire** (no deadline); proposals past their validity date cannot
  be submitted, approved or marked sent.

### 5. Opt-out and personal data

- **An opted-out contact never gets a new draft**, and no draft towards one is submitted,
  approved or marked sent. Enforced three times: in the domain (`ensureReachable`), in the use
  cases (the contact row is read `FOR SHARE`), and by a trigger on `outreach_drafts` that refuses
  the insert or the status change (rejection is still allowed). The trigger locks the contact row
  `FOR SHARE`, so a concurrent opt-out and submission are serialised.
- **One-way in v1:** a trigger refuses undoing or re-dating an opt-out; opting back in needs
  recorded consent, which is part of the paused PDPA work.
- **Contact data stays in the records.** Never in logs (the API never logs bodies), audit
  metadata (ids, sources, channels and changed field names only), outbox payloads or approval
  payloads. The MCP server drops email and phone while parsing API responses, and its
  `add_contact` takes name and role only: a model sees what drafting needs and nothing more.
- **No DELETE grants** on pipeline tables: records are history; erasure is the paused PDPA
  workflow (offboarding handles brands).

### 6. Permissions (deny by default)

| Permission         | Roles                                                                                 | Why                                                                |
| ------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `pipeline.read`    | agency_owner, strategist, creative, ops, client_admin, client_approver, client_viewer | Who runs or follows the brand's sales; not engineer or performance |
| `pipeline.write`   | agency_owner, strategist, ops, client_admin                                           | Who keeps the sales records and records opt-outs and sends         |
| `pipeline.approve` | agency_owner, strategist, client_admin, client_approver                               | Who may commit the brand's name and prices to a prospect           |

Contacts are personal data, so read access follows need: operating the platform or buying media
needs no prospect names.

### 7. API, Console and MCP

- **API:** 28 routes under `/v1/tenants/{t}/brands/{b}/pipeline/…` (ICP, accounts, contacts and
  opt-out, deals and stage moves, forecast, outreach and proposals with submission, decision,
  sent and outcome). Keyset pagination by id; strict bodies; amounts as integers.
- **Console** ("ไปป์ไลน์ B2B"): deals grouped by stage with totals per currency, the forecast,
  the approval queue for outreach and proposals, account and contact pages (opt-out button),
  deal pages (stage moves including won and lost), and the ICP form.
- **MCP** (the caller's token, ADR 0029): `get_icp`, `list_accounts`, `get_account`,
  `create_account` (source required), `add_contact`, `list_deals`, `create_deal`,
  `move_deal_stage` (open stages only: won and lost stay in the Console), `get_forecast`,
  `draft_outreach` (refused for opted-out contacts, with a plain explanation),
  `draft_proposal` (returns the system's totals), `submit_for_approval`. Prompts:
  `research_account` (public company information only, cite sources, record the source, no
  scraping of platforms that forbid it), `draft_outreach_message` (brand voice and guardrails
  from the approved profile, never a prohibited claim, an opt-out line), `draft_proposal` (only
  approved offers and prices; totals come from the system, not the chat).
- **The contract stays in one place:** `@agency-os/pipeline/contract` exports the closed lists
  and limits with no database code; the API route schemas, the Console's form lists and the MCP
  tool schemas use it.

## Alternatives considered

### Decide pipeline approvals in the generic queue and sync the draft from `approval.decided`

- **Pros:** one place to decide everything.
- **Cons:** the draft lags its approval (eventual consistency through the outbox and a worker),
  the queue's permission (`approval.decide`) is not the pipeline's, and a crash in between leaves
  a draft that says pending while its request says approved.
- **Why not chosen:** one transaction is simpler and always consistent.

### A separate approval table inside the pipeline

- **Pros:** no change to the approvals module.
- **Cons:** two approval systems, two audit vocabularies, and the agency's approval queue would
  not show pipeline items.
- **Why not chosen:** the approvals module exists for exactly this.

### Proposal lines as JSON on the proposal row

- **Pros:** one insert, one read.
- **Cons:** the database could not check each line's total.
- **Why not chosen:** a separate append-only table lets a CHECK enforce
  `line_total = quantity × unit_price`.

### Four-eyes approval (the drafter may not approve)

- **Pros:** stronger control.
- **Cons:** with chat drafting under a person's token, the founder could never approve his own
  drafts in a one-person team.
- **Why not chosen for v1:** revisit per tenant when teams grow; the audit log already records
  who drafted and who approved.

## Consequences

- **Outreach is lawful by construction:** every contact has a source, opt-outs are final and
  checked at every outward step, and nothing leaves the system without a person's approval and a
  person's send.
- **The forecast is honest:** weighted per month, never mixing currencies, never overstating.
- **The approvals module is now usable inside another module's transaction**, and can reserve
  kinds for their module; booking or content can use the same pattern.
- **Not built in v1 (open items):** follow-up sequences and reminders; automatic stage moves when
  a proposal is marked sent; editing a draft (a new draft replaces it); four-eyes approval;
  consent, re-consent and erasure of contact data (paused PDPA work); importing accounts in bulk.
