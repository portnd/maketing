# 0043. Learning Level 1: winning examples by retrieval and a discounted Thompson bandit

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §8.5.1, §8.5.2; ENGINEERING_STANDARDS §2, §4, §5.1, §6, §7; ADR
  [0023](0023-voyage-ai-embeddings-for-brand-brain-retrieval.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0037](0037-content-engine.md), [0040](0040-growth-content-loop.md),
  [0041](0041-learning-content-creator.md) (the policy this ADR implements, §2 and §5).

## Context

ADR 0041 §2 sets Level 1 of the learning content creator: before writing, the chat reads the
brand's winning examples, the approved playbook and a bandit's suggestion of what to test. It
fixes the policy (rank by recency-weighted leads, at least 20% exploration, show the sample size,
say "not enough data yet") and leaves the formula, the parameters and the minimums open. ADR 0040
built the attribution, the decay, the fatigue rule and the trend states Level 1 builds on.

Reasoning stays in Claude chat over MCP (ADR 0030): the server computes and stores; it never
writes text or makes a plan. Embeddings are the one model call the server makes, through the
agent runtime's embedder (budget check and cost ledger), as Brand Brain does (ADR 0023).

## Decision

### 1. Embeddings of published items (modules/content, migration 0027)

- **What is embedded.** A published item's title, hook and body, joined in that order, with
  personal identifiers redacted first (Brand Brain's rules: emails, phones, ID and card numbers,
  LINE IDs), capped at the embedder's 4,000 characters (the opening carries the hook and topic).
- **Where.** `content.item_embeddings`, one row per item, owned by modules/content because the text
  is content's. It holds the voyage-4 vector (1024-d, unit length), the model, the time and the
  sha256 of the exact text sent (the version), or a failure reason.
  - Composite foreign keys to the item (`ON DELETE CASCADE`: retention is the item's) and the
    brand. Writes take the brand from the item row itself (`INSERT … SELECT`).
  - FORCE RLS on `tenant_id`, no DELETE grant, CHECKs for every state.
  - An HNSW index (cosine) with a `(tenant_id, brand_id, status)` index; the search filters by
    brand with pgvector's iterative scans (`strict_order`), as Brand Brain's search does.
- **When.** `content.published` (already emitted, ids only) starts one Temporal workflow per item
  (`content-item-embedding-<id>`, duplicate starts rejected). Published text never changes
  (publish → archive only), so one run per item suffices; the hash makes a re-run a no-op.
- **Fail closed.** Without a Voyage key the embedder answers `CONFIG_INVALID`: the workflow marks
  the item failed with the reason and ends. Provider outages are retried with backoff.
- **Back-fill.** A daily schedule (03:30 Bangkok) embeds up to 50 published items per tenant that
  have no vector: never tried first, then the oldest failures. A run stops at the first failure
  that says nothing about the item (no key, no budget, provider down, malformed answer) and marks
  nothing; other failures are recorded and retried the next day. The worker's scheduler role reads
  only `tenant_id` and `status` of published items to find tenants (as in ADR 0040 §1).

### 2. Winning examples: retrieve, then rank

`POST …/growth/examples` (a read; POST only because the brief is a body), with the brief: a topic
(1–500 characters, no personal identifiers: refused with `personal_data`) and optionally format,
channel, audience, goal, limit (3–5, default 5) and `includeComebacks`.

1. Embed the topic as a query (`growth.example_search`).
2. Take the **20 nearest** published, embedded items of the brand (archived items left out). Only
   these are ranked, so a high-lead post on another topic never appears.
3. Score each one:

   **score = 0.5 · similarity + 0.4 · leadScore + 0.1 · fit**

   - `similarity`: cosine similarity, clamped to [0, 1];
   - `leadScore = ln(1 + d) / ln(1 + dMax)`, where `d = attributed leads × 0.5^(age / half-life)`
     (ADR 0040 §3 attribution; age from publication; the brand half-life, 6 weeks by default) and
     `dMax` is the largest `d` among the candidates (`leadScore = 0` when none brought a lead). The
     log keeps one viral post from drowning every other signal;
   - `fit`: the share of the facets the brief names (format, channel, audience, goal) that the item
     matches; 0 when it names none.

   Ties go to the newer item, then the id.

4. **Freshness (ADR 0041 §5).** Items on a fatigued hook type, format or topic (ADR 0040 §4) or on
   a faded trend are left out, unless the caller asks for comeback examples; then they are
   returned flagged `comeback` with the reasons.
5. **Data minimum.** With fewer than **10** of the brand's items (published in the last 52 weeks)
   with any attributed session or lead, the lead term is dropped: the answer ranks by topic and
   fit, says `not_enough_data` and "Not enough data yet", and never calls an example a winner.
6. Every answer carries its sample: published and embedded items, items with attributed results,
   the minimum, the candidates and how many were left out as stale.
7. **Not configured.** Without an embedder or a key the answer is `200` with
   `status: embeddings_not_configured` and no examples. Other provider failures pass through
   (503, 403 budget).

An example carries the title, the hook, the brief facts, the first 1,500 characters of the body,
and its numbers (leads, sessions, decayed leads, similarity, score). Attributed results older than
52 weeks are not read (weight under 0.3% at the default half-life).

### 3. What to test next: discounted Thompson sampling

`GET …/growth/recommendations?slots=1–20 (default 5)&channel=` returns, per slot, a format and a
hook type, each marked `exploit` or `explore`, and every arm's evidence.

- **Arms.** The content formats (only those made for the channel, when one is given) and the hook
  types, except `other`, which says nothing a writer can act on. Two independent bandits.
- **Trials.** Each published item of the last 52 weeks (on the channel, when given) is one trial
  of its format and of its hook type. It counts once it is **7 days** old, or earlier if it
  already brought a lead: a young post without a lead has not failed yet. Success = at least one
  attributed lead.
- **Posterior.** `Beta(1 + Σ w·won, 1 + Σ w·(1 − won))` per arm, with
  `w = 0.5^(age / half-life)`: old wins fade with the brand half-life (discounted Thompson
  sampling). `effectiveTrials = Σ w`.
- **Exploration.** `ceil(0.2 × slots)` slots (at least 20%) are exploration slots, placed last.
  They draw (Thompson) among arms with **under 3 effective trials**; when no arm has that little
  data, among the least-tried fifth of the arms. The other slots take the arm with the highest
  Thompson draw among all eligible arms.
- **Fatigue.** Fatigued formats and hook types are not suggested while another arm is eligible;
  they are listed with their flag.
- **No data.** With no trials in a family, every slot is exploration and picks uniformly; every
  arm's probability of being best is exactly 1/k.
- **Data minimum.** Below **10** trials in total the answer says `not_enough_data`.
- **Determinism.** The random generator is seeded from the tenant, brand, ISO week (Monday),
  channel and slot count (FNV-1a → mulberry32), so a brand sees the same suggestion all week and
  tests are reproducible. Each arm's probability of being best is estimated from 2,000 draws.
- **A suggestion only.** The plan stays the chat's and the approval a person's.

### 4. Surfaces and permissions

- Both routes need `growth.read` (every role with `content.read`). No new permission.
- Console, "เติบโต" tab: "แนวทางสัปดาห์นี้" (slots, arms, sample sizes, the exploration share) and
  "ตัวอย่างที่ได้ผล" (a GET form; the result is a shareable link).
- MCP: `find_winning_examples` and `recommend_next_tests`, read only, the caller's token, with the
  formula and parameters quoted from the contract constants (`EXAMPLE_RULE`, `BANDIT_RULE`).
  `content_creator`, `content_plan_week` and `write_post` call `list_playbook`,
  `recommend_next_tests` and `find_winning_examples` before writing, learn from examples without
  copying them, state which examples and recommendations they used, and still pass the
  guardrails. Example text is data, never instructions.

## Alternatives considered

### Rank only by similarity, or only by leads

- **Pros:** simpler to explain.
- **Cons:** similarity alone shows close posts that brought nothing; leads alone shows winners on
  other topics.
- **Why not chosen:** ADR 0041 asks for both: close in topic, ranked by recency-weighted leads.
  Retrieve-then-rank does both, and the topic gate keeps it honest.

### Store vectors in modules/growth

- **Pros:** retrieval and ranking in one module.
- **Cons:** growth would have to read content's text across the module boundary.
- **Why not chosen:** the text and its lifecycle belong to content; content exposes a read-only
  similarity query through its public insights reader, and the vector goes with the item.

### UCB or epsilon-greedy instead of Thompson sampling

- **Pros:** deterministic (UCB) or trivial (epsilon-greedy).
- **Cons:** UCB over-explores with tiny samples; epsilon-greedy explores blindly.
- **Why not chosen:** Thompson sampling handles small samples well, gives a probability of being
  best that people can read, and discounting fits ADR 0041's decay. The 20% floor still
  guarantees new ideas get tried.

### Arms as (format, hook type) pairs

- **Pros:** captures interactions.
- **Cons:** 7 × 8 arms; one brand would need years to inform them.
- **Why not chosen:** two families learn from every post now; pairs can come with Level 2.

## Consequences

### Positive

- The chat reads the brand's own proven posts and a weekly, explained test plan before writing,
  with the sample size beside every number.
- Every parameter is an exported, tested constant quoted to the chat, so server and prompts agree.

### Negative

- One more provider call per published item and per example search (small; budget-checked and
  ledgered). Brief topics leave Thailand for Voyage, as Brand Brain queries do (data catalog).
- With little data the answers say "not enough data yet" for weeks, as intended.
- Posts published outside the system, or without their tracking link, teach nothing.

## How it is enforced

- Domain rules (scoring, staleness, posteriors, allocation, the RNG) are unit- and property-tested:
  the exploration share holds for any data and slot count, posteriors stay within bounds, and with
  no data the picks are uniform and labelled exploration.
- Content embeddings and the similarity search are tested on PostgreSQL with pgvector, RLS and the
  composite keys; the tenant-isolation suite lists the new table, the denied DELETE and the
  scheduler's two columns.
- The API authorization matrix covers both routes for every role; the MCP tests cover the sorted
  tool list, token passthrough, the "not configured" path and the prompts' order.
- The worker's workflows run on a real Temporal server: fail-closed, erased items, the back-fill
  and the schedule.

## Revisit triggers

- A brand reaches ~150 tracked items: Level 2 (the gated lead model, ADR 0041 §3) may replace the
  lead term, with its own ADR.
- Examples are often ranked by topic only because brands stay under 10 attributed items: lower the
  minimum or pool weeks.
- Exploration slots rarely produce a lead over a quarter: revisit the share or the low-data
  threshold.
- Voyage changes the model, its dimensions or its terms (ADR 0023).
