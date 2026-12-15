# 0052. Progress reporting: a frozen pre-marketing baseline and weekly or monthly progress against it

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Founder (sole decision-maker; asked for it 2026-12-14), Claude
- **Related:** ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md) (the chat writes, the server computes),
  [0034](0034-reporting-engine.md) (its revisit trigger: reporting that needs
  more than analytics data), [0050](0050-local-search-engine-v1.md) (the GEO baseline, a separate
  thing).

## Context

The founder asked for two things:

1. a **baseline report** taken before marketing starts, so the agency can show where a brand stood;
2. **weekly and monthly reports** that show progress and growth since then.

The weekly summary of ADR 0034 compares one week with the week before and a four-week average, and
only with analytics data (Search Console, GA4, Meta Ads). Growth since the agency started needs more:

- a fixed starting point that does not move when data is re-synced or a connection is added later;
- the other engines: reviews and rating (Local Search), B2B deals, bookings, published content;
- counts no connector reaches today: LINE OA friends, social followers and inquiries that arrive by
  chat or phone. A brand without a website (client #1) has nothing else at the start;
- an honest answer when something was not measured. Treating "no data" as zero would show fake
  growth the day a source is connected.

ADR 0034 named this case as the trigger to split reporting into its own module.

## Decision

### 1. A new module, `modules/reporting`, schema `reporting`

It owns the metric catalogue, the baseline, the counts recorded by hand and the report. It reads
every engine only through small read ports adapted in the composition root (`apps/api`):

| Source       | Read                                                                                             | Through                                             |
| ------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Analytics    | connections (history start, synced through, status) and brand daily totals of active connections | existing `ConnectionsService`, `MetricTotalsReader` |
| Local Search | first review, last import, reviews in range; newest rating snapshot per listing                  | new `LocalSearchReportingFacts`                     |
| Pipeline     | first record, deals created, deals won and won value per currency                                | new `PipelineReportingFacts`                        |
| Booking      | first record, bookings requested, bookings completed                                             | new `BookingReportingFacts`                         |
| Content      | first item, items published                                                                      | new `ContentReportingFacts`                         |

Each reader returns aggregates only (counts, sums, dates), never names, contacts or text, in the
tenant's RLS scope. Days are Bangkok calendar days.

### 2. A fixed catalogue of 23 metrics

Search clicks and impressions, sessions, key events, revenue, Meta spend, leads and purchases,
Google rating and review count, new reviews, new deals, deals won and won value, bookings requested
and completed, content published, inquiries, LINE friends and four follower counts. Each has a
source, an area, a Thai label, a unit (count, money in minor units per currency, rating × 100), a
direction (up is good, down is good, or neutral for ad spend) and a minimum volume below which a
change is not judged.

- **Flows** (clicks, inquiries, bookings) are compared as a rate per covered day, so a week, a
  month and a 28-day baseline compare fairly.
- **Levels** (followers, rating) are compared as they stood on the newest reading at most 35 days
  old.

### 3. Unknown is not zero

A day counts only when a source covered it:

- analytics: from the latest history start to the earliest synced-through day of the provider's
  active connections;
- engines that record as things happen (pipeline, booking, content): from their first record to
  today;
- reviews: from the oldest review to the last import;
- counts recorded by hand: only a range fully inside the period.

A metric with no covered day is `not_tracked`; with some, `partial` (the covered days are stated).

### 4. The baseline is frozen

`capture_baseline` reads every source over the 28, 56 or 90 days before `marketingStart` (no later
than today, at most a year back), and levels as of that day. It stores the figures in
`reporting.baseline_metrics`, append-only. A brand has one current baseline. Capturing again needs
a reason, and the old baseline stays as history. Audited as `reporting.baseline_captured`.

### 5. Counts recorded by hand

`reporting.metric_observations` holds followers and LINE friends on one day, and inquiries over 1
to 92 days. Each count has a source: `public_page` (needs the page URL), `platform_insights`,
`client` or `team`. Recording the same metric and days again corrects the value; a range that
overlaps another is refused by a database exclusion constraint. There is no delete. Recorded and
corrected counts are audited with the numbers only, never the note.

### 6. The report is computed on demand

`get_progress_report` takes a week (Monday to Sunday) or a calendar month. Without a start it uses
the last one that has ended; a running period is counted through today and marked `inProgress`.
Each row compares the period with the period before and with the baseline. Its verdict is judged
against the baseline when the baseline tracked it, otherwise against the period before:

- `improved` or `declined`: 5 % or more (for ratings, 0.1★ or more);
- `steady`;
- `low_volume`: too small to judge;
- `neutral`: ad spend;
- `no_comparison`.

The report lists the top three movers each way, the untracked metrics, the baseline pace over the
period and the weeks since marketing started. It is deterministic. Nothing is stored: the numbers
come from the engines' own facts, so a re-sync corrects every report at once.

### 7. Permissions and surfaces

- **Permissions:** reading needs `analytics.read`; capturing a baseline and recording counts need
  `analytics.manage`. Both carry aggregates only.
- **HTTP routes:** `/v1/tenants/:tenantId/brands/:brandId/progress/{baselines,observations,report}`.
- **MCP tools:** `get_baseline`, `capture_baseline`, `record_metric_observation`,
  `list_metric_observations` and `get_progress_report`.
- **MCP prompts:** `baseline_report` and `progress_report`. The chat writes the Thai report as a
  draft from the numbers it is given, and says what is not measured. It never invents a number or
  a cause (ADR 0030).

### 8. Indexes

Concurrent indexes on reviews (`reviewed_on`), bookings (`created_at`) and deals (`created_at`) keep
the range counts off sequential scans.

## Alternatives considered

### Extend the analytics weekly summary

- **Why not chosen:** it would pull pipeline, booking, content and Local Search reads into
  analytics. It has no place for a frozen starting point or hand-recorded counts. ADR 0034 named
  this as the point to split.

### Store every weekly and monthly report

- **Why not chosen:** stored figures go stale when a source re-syncs or a late import lands.
  Computing on demand from the engines' facts keeps one truth. Only the baseline is frozen, because
  it must not move.
- **When to revisit:** when reports are sent to clients on a schedule. Then the sent copy, with its
  Thai text, is stored as a record of what was sent.

### Let the chat compute the comparisons

- **Why not chosen:** ADR 0030 keeps numbers on the server. A model summing days or picking a
  comparison would drift between runs and could not be tested.

## Consequences

### Positive

- The agency can show growth since it started for every brand, including one with no website, from
  the first week.
- Gaps are explicit. A source connected later shows as "not tracked before" rather than as growth.
- One module owns reporting, and engines expose only aggregate reads.

### Negative

- Counts recorded by hand depend on someone recording them. The prompts ask for them, but a missed
  month stays unknown.
- A report reads several engines in sequence. This is fine for one brand on demand; scheduled
  reports across many brands would move to Temporal.

### Follow-ups

- Scheduled sending of the monthly report to clients, as an approval-gated outbound message
  (stores the sent copy).
- Content reach and engagement per period, once content metrics carry a date.
- A report view in the Ops Console and the client portal.
