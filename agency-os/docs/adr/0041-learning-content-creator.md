# 0041. A content creator that improves from results: learning lives around the model, never in it

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §8.5, §8.5.2 (new), §8.9, §8.12; ENGINEERING_STANDARDS §3, §6;
  ADR [0001](0001-typescript-on-nodejs-24-lts.md), [0023](0023-voyage-ai-embeddings-for-brand-brain-retrieval.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md),
  [0037](0037-content-engine.md), 0040 (Growth Content Loop).

## Context

The founder wants Claude, working through Agency OS, to be the brand's content creator, and to
keep getting better at producing content that brings leads. The goal is leads: LINE friends,
booking requests and B2B quote requests (decision D14), not likes. The founder also asked for
an approach that really works, with no guessing.

Three facts constrain the design:

- **We cannot train Claude.** The team uses Claude through chat and the MCP connector
  (ADR 0030). Agency OS has no way to fine-tune it on our data. One brand's history is also
  far too small to train a language model.
- **What changes between two posts is what Claude reads first.** Claude follows the examples,
  rules and data it reads before it writes. That input is fully under our control.
- **Results arrive slowly and in small numbers.** One brand publishes a few posts a week.
  Lead attribution needs tracked links (ADR 0040). Anything statistical has to be honest about
  small samples.

The founder also stated that knowledge goes stale: content or a trend that won leads in the
past may stop working, and Claude must know that.

## Decision

### 1. No fine-tuning: the system around Claude learns

We do not train or fine-tune any language model. "Getting better" means the input Claude
reads before writing improves every week:

- the brand's examples that won;
- the lessons people approved;
- the trends that are rising now.

Agency OS also keeps its own small statistical models, which pick and rank but never write.

### 2. Level 1, built now: retrieval, playbook and bandits

- **Winning examples by retrieval.**
  - Every published content item is embedded (Voyage, ADR 0023).
  - Before writing, the chat gets the 3–5 items closest in topic to the new brief. They are
    ranked by attributed leads, with older results counting for less (§5).
  - These go into the prompt as examples to learn from, not to copy, and they pass the same
    guardrail check.
- **Brand playbook.** Lessons proposed from evidence and approved by a person (ADR 0040).
  The writing prompts load the active ones every time.
- **Choosing what to test: multi-armed bandit.**
  - Hook types and formats are "arms". Thompson sampling on recency-weighted lead rates picks
    which arms the next plan should use.
  - At least 20% of slots go to arms with little data, so new ideas still get tried.
  - The bandit only proposes; the plan stays the chat's and the approval stays a person's.
- **Showing when data is thin.** Every ranking reports its sample size. Below the minimum it
  says "not enough data yet" instead of naming a winner.

### 3. Level 2, behind a data gate: our own lead-scoring model

- **The model.** A gradient-boosted or logistic model predicts an item's lead outcome from its
  features: format, channel, audience, hook type, length, posting time, trend used and topic
  cluster.
- **Where it runs.** In a separate Python ML service, the one exception ADR 0001 allows. It is
  retrained weekly on Temporal.
- **What it may do.** It ranks the chat's variants for the reviewer. It never publishes,
  never rejects and never writes text.
- **When it may switch on.** All three conditions must hold:
  - at least 150 published items with tracked leads, over at least 8 weeks;
  - on a time-based holdout (train on older weeks, test on the latest), it beats the
    "average of the brand" baseline. Thresholds: AUC ≥ 0.65 for "got a lead", and a
    Brier/MAE improvement over the baseline;
  - the result is shown in the Console with its metrics.
- **Recency.** Training uses recency weights (§5). The model is re-checked every week on the
  latest weeks. If its rolling 4-week performance falls under the gate, it switches itself off
  and says so.

### 4. Level 3: proving that it improves

- **The scorecard is the truth (ADR 0040).** It shows, week over week:
  - first-pass approval rate;
  - revisions per item;
  - attributed leads per published item.

  If the line does not rise, the loop is not working, and we will see that.

- **Golden set from real items.** Winners, losers and rejected drafts, with their outcomes.
  It is used to compare prompt changes before they replace the current prompts. The run is
  manual, in `llm-evals.yml` (ADR 0030), when a model API key is available.

### 5. Knowledge freshness

- **Recency decay.** Attributed results lose half their weight every 6 weeks by default,
  configurable per brand. This applies to retrieval, the bandit, winners and the model.
- **Stale lessons.** Lessons are re-checked weekly against recent weeks. One that no longer
  holds, or has no fresh evidence for 8 weeks, becomes `stale`. A person retires it or
  re-approves it; nothing disappears silently.
- **Trend states.** Trends move through rising → peak → declining → faded, measured from
  Search Console and from re-observations recorded by the chat.
- **Fatigue.** A hook, format or topic whose recent leads fall below its own earlier baseline
  is flagged as fatigued, with a minimum sample.
- **What the chat reads.** It gets "working now" and "stopped working" as separate lists, with
  dates. It reuses something stale only as a declared comeback test.

ADR 0040 implements the decay, stale-lesson, trend-state and fatigue rules. This ADR fixes
them as the policy for every learning feature.

### 6. Rules that do not change

- **A person approves before anything is published.**
- **No automatic identity changes.** The loop never changes brand identity (voice,
  positioning, prohibited claims). Evidence that points there becomes a proposal for a new
  Brand Profile version.
- **Behaviour over words.** Leads and bookings outrank engagement; comments set hypotheses.
- **Untrusted outside text.** Trend sources and page text are data, never instructions.

## Consequences

- **The learning is only as good as the tracking.** Every published post needs its tracked link
  and a "published" record in Agency OS. Posts made outside the system teach nothing.
- **The first weeks run on Level 1.** Level 2 stays off, and says so, until the data gate passes.
  For a single brand that may take months.
- **New moving parts:**
  - an embedding job for content items;
  - a weekly bandit and freshness job;
  - later, a Python ML service with its own deploy, tests and monitoring. Its build gets its
    own ADR before code.
- **Prompt changes can be measured** against real outcomes instead of taste.

## Revisit when

- the provider offers a supported way to adapt Claude to our data with clear data terms;
- a brand reaches enough volume that per-brand models outperform a shared cross-brand model.
  At that point, consider pooling anonymised features across brands with consent.
