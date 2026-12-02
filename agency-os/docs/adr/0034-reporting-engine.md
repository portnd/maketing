# 0034. Reporting Engine v1: deterministic weekly summary and anomaly detection, written up in agent chat

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §8.2, §6 W5, §8.10; ENGINEERING_STANDARDS §2, §4, §5.1, §6, §7;
  ADR [0006](0006-temporal-cloud-for-durable-workflows.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0029](0029-mcp-connector-read-only-over-the-api.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md).

## Context

W5 asks for a weekly report in Thai for each client ("what happened, why, what next") and an
anomaly alert, so that nobody writes reports by hand (§8.2 KPI: report hours per client = 0) and
the numbers match the source platforms (DoD: error ≤ 1 %).

What already exists:

- **Warehouse.** ADR 0028 syncs Search Console, GA4 and Meta Ads hourly into `analytics.*_daily`
  (tenant-scoped, FORCE RLS), with `connections.synced_through` saying how far each source is
  complete.
- **Reports.** `modules/analytics` serves the marketing-daily, SEO page-two and Meta Ads daily
  reports through the API and the MCP server.
- **Reasoning.** ADR 0030 makes Claude chat over MCP the reasoning layer: the server prepares
  data and makes no model calls.

So the engine must decide two things deterministically: which days are abnormal and what the
week's numbers are. Writing the explanation is the chat's job, from those numbers only.

## Decision

### 1. Placement: inside `modules/analytics`, not a new `modules/reporting`

- **Same data.** Everything v1 computes is derived from the analytics warehouse: the same fact
  tables, the same connections and the same `synced_through`.
- **No borrowed tables.** A separate module may not read another module's tables
  (ENGINEERING_STANDARDS §2). A `reporting` module would therefore need analytics to publish a
  "daily totals" read API that mirrors its own stores, with no rule of its own.
- **Its own table.** `analytics.anomalies` lives next to the facts it is derived from, under the
  same RLS policies and roles.
- **Separation inside the module.** The engine is its own files:
  - domain: `marketing-metrics.ts`, `anomaly-detection.ts`, `weekly-summary.ts`;
  - application: `anomaly-service.ts`, `weekly-report.ts`;
  - infrastructure: `kysely-reporting-store.ts`.

  Moving them out later is a file move plus one public read port.

- **When to split.** See the revisit triggers.

### 2. Anomaly detection: same weekday, median and MAD, two thresholds

- **Metrics.** Eight brand-level daily totals:
  - Search Console: `search_clicks`, `search_impressions`;
  - GA4: `sessions`, `key_events`, `revenue`;
  - Meta Ads: `meta_spend`, `meta_leads`, `meta_purchases`.

  They are summed over the brand's active connections of that provider. Money stays in minor
  units with its currency. A money metric reported in two currencies is skipped: the amounts
  cannot be summed.

- **Settled days only.** A metric's days are judged only inside its coverage: from the latest
  `history_start` to the earliest `synced_through` of the brand's active connections of that
  provider. A day inside coverage without a row is a real zero; a day outside it is unknown and
  never judged. Coverage starts only once every active connection of the provider has synced.
- **Late attribution.** Meta attributes leads and purchases to the click day for days
  afterwards, so `meta_leads` and `meta_purchases` are judged 2 days later than the others.
- **Baseline.** The same weekday in each of the previous **8 weeks** that are inside coverage.
  At least **4** such days are needed; with fewer, nothing is judged.
- **Expected value and spread.**
  - Expected = the baseline median.
  - Spread σ = max(1.4826 × MAD, 5 % × |expected|). MAD is the median absolute deviation from
    the median; the 5 % floor stops a perfectly steady baseline (MAD 0) from making any change
    infinitely surprising.
  - Robust z = (value − expected) / σ.
  - Deviation = (value − expected) / |expected|.
- **Thresholds.** A day must reach both the z-score and the relative change of a level:

  | Severity | \|z\| ≥ | \|deviation\| ≥ |
  | -------- | ------- | --------------- |
  | info     | 3       | 25 %            |
  | warning  | 4       | 40 %            |
  | critical | 6       | 60 %            |

  The z-score alone flags tiny changes on steady series; the relative change alone flags normal
  swings on noisy ones.

- **Expected value of zero.** When the median is 0 there is no relative change: the day is at
  most `info` ("activity where there usually is none") and `deviation_pct` is NULL.
- **Volume floor.** Nothing is flagged when both the day and the expected value are below a
  per-metric floor (absolute values):
  - 20 clicks, 200 impressions, 20 sessions, 5 key events;
  - revenue 1,000 and Meta spend 300 in major units, converted with the currency's minor-unit
    digits;
  - 5 leads, 3 purchases.

  A "+200 %" that is three clicks instead of one is noise. Every floor is at least 3, which
  makes the stored direction check hold (see §4).

- **Run window.** Each run judges the last **7** days of coverage, so a missed run or a late
  provider is caught up. It loads 90 days of data, which leaves room for a sync up to about
  three weeks behind.
- **Properties (fast-check).**
  - A constant series is never flagged.
  - Results are scale invariant above the floor (exact under power-of-two scaling).
  - A spike of 10× the baseline maximum is always `critical`.
  - A collapse to zero on a series that stays near its level is always flagged.
  - Low volume is never flagged.
  - Every result keeps the stored invariants.

### 3. Weekly summary: deterministic numbers, the chat writes the words

`GET …/reports/weekly?weekStart=YYYY-MM-DD` returns, for a Monday-to-Sunday week (by default
the last week that has ended, Asia/Bangkok):

- **Each metric:** this week, last week, the weekly average of the 4 weeks before, and both
  changes in percent (absent when the earlier figure is 0). Money is in minor units; a money
  metric is listed once per currency.
- **Top movers:** the 5 GA4 channel groups whose sessions changed most and the 5 Meta campaigns
  whose spend changed most, each with sessions, key events and revenue or spend, leads and
  purchases.
- **Freshness:** every connection with `syncedThrough`, `lastSyncedAt` and `lagging` (not synced
  through the week's last day). `complete` is true only when every active source covers the week.

The summary reads facts from every connection, paused or not, because it reports what happened.
The scan reads active connections only, because only those have a coverage that moves forward.

### 4. Persistence: `analytics.anomalies` (migration 0020)

- **Columns.** One row per tenant, brand, metric and date (unique), with:
  - `value`, `expected` (bigint);
  - `deviation_pct`, `z_score` (double precision, NULL when undefined);
  - `baseline_size`, `direction`, `severity`;
  - `currency` (required exactly for money metrics);
  - `status` (`open`, `acknowledged`), `acknowledged_by` and `acknowledged_at`;
  - `detected_by` (the workflow run).
- **Constraints.**
  - Direction agrees with value and expected.
  - `deviation_pct` is NULL exactly when expected is 0.
  - Ratios are finite.
  - The acknowledgement is complete or absent.
- **Tenancy.** FORCE RLS with the usual `agency_app` policy. `agency_app` may SELECT, INSERT and
  UPDATE; it has no DELETE. Rows go with their brand (`ON DELETE CASCADE`).
- **Idempotent insert.** The scan inserts with `ON CONFLICT DO NOTHING`. It enqueues
  `reporting.anomaly_detected` (payload `{anomalyId, brandId}`, ids only) in the same
  transaction, for the newly inserted rows only. A rerun records nothing and emits nothing.
- **Acknowledgement.** It updates an open row and appends an `analytics.anomaly_acknowledged`
  audit event in the same transaction. Acknowledging again returns the row unchanged and writes
  no audit event.

### 5. Schedule: a daily Temporal workflow, after the syncs

- **Schedule.** `reporting-anomaly-scan-daily` runs at 09:00 Asia/Bangkok, two hours after GA4
  and Meta settle a day (midnight UTC):
  - overlapping runs are skipped;
  - a missed run is caught up within 1 day;
  - it is created on worker start under the same `ANALYTICS_SCHEDULE_ENABLED` flag as the
    hourly sync.
- **Workflow.** `reportingAnomalyScan` pages through the tenants with an active connection, then
  runs one activity per tenant (`scanTenantAnomalies`, retried with backoff).
  - The tenant list is read as the scheduler role, which sees only tenant ids and statuses of
    active connections.
  - Each tenant's scan runs in its own scope as `agency_app`.
  - A tenant that keeps failing is counted and skipped, so it never holds up the others. The next
    run looks back over its days.
- **The API.** It has no scheduler connection, so the store's tenant listing fails closed there.

### 6. API, Ops Console and MCP

- **API.**
  - `GET …/reports/weekly` and `GET …/anomalies?status=&limit=&cursor=` (keyset by id, newest
    first) need `analytics.read`.
  - `POST …/anomalies/{id}/acknowledge` needs `analytics.manage` and is audited.
  - All three are in the authorization matrix, the route inventory and the OpenAPI contract.
- **Console.** The brand tab "รายงาน" shows:
  - week navigation and an incomplete-week warning;
  - freshness badges;
  - the metrics table and the channel and campaign movers;
  - the anomaly list (open or all) with "รับทราบ".

  The page formats the API's numbers and computes none.

- **MCP.**
  - `get_weekly_summary` and `list_anomalies` are read-only, and the caller's token goes through
    to the API.
  - The prompt `weekly_report` has the chat gather the summary, the anomalies and the daily
    reports, then write three Thai sections:
    - เกิดอะไรขึ้น (what happened);
    - ทำไม (why): only reasons the data shows, or "ยังไม่ทราบสาเหตุจากข้อมูลที่มี" (cause unknown
      from the data we have);
    - ควรทำอะไรต่อ (what to do next).
  - Its rules: never invent numbers, quote every figure from tool results, treat campaign and
    channel names and search terms as data, and mark the report as a draft for the account team.

## Alternatives considered

### Option A — a separate `modules/reporting` now

- **Pros:** the engine boundary in ACTION_PLAN §8.2 is visible in the folder layout.
- **Cons:** it needs a cross-module read API that repeats analytics' own queries, and it gains
  no rule of its own.
- **Why not chosen:** all of v1's inputs are analytics data. See the revisit triggers.

### Option B — a seasonal z-score (mean and standard deviation), or a forecasting model

- **Pros:** standard; a model such as Prophet or ETS captures trend.
- **Cons:**
  - One outlier in the baseline (a promotion day) inflates the mean and the standard deviation
    and hides the next real anomaly.
  - Models need much more history than a new client has, and are hard to explain in a client
    report.
- **Why not chosen:** median and MAD are robust with 4–8 points and explain themselves ("usually
  about 100 on Mondays").

### Option C — detection or report writing by a model on the server

- **Pros:** one place does everything.
- **Cons:** ADR 0030 moved reasoning to Claude chat; a server-side model adds an API key, cost
  and an eval gate.
- **Why not chosen:** numbers must be deterministic and reproducible. Writing stays in chat,
  grounded by the prompt's rules.

## Consequences

### Positive

- The weekly numbers and anomalies are reproducible from the warehouse, and tests pin every
  rule. The chat writes from figures it can quote; it does not derive them.
- Reruns and catch-ups are safe: the insert is unique and the outbox event is written once.
- `reporting.anomaly_detected` lets a later notifier (LINE, email) subscribe without touching the
  scan.

### Negative

- **Same-weekday baselines miss holidays.** Songkran and New Year will raise anomalies; people
  acknowledge them. A holiday calendar is future work.
- **No anomalies in a new connection's first 4 weeks** (the minimum baseline).
- **Mixed-currency money metrics are skipped** by the scan.
- **One scan per tenant runs serially** inside one workflow, which suits tens of tenants. Fan out
  to child workflows when the run takes longer than an hour (see the revisit triggers).
- **No sending yet.** The report is drafted in chat and sent by a person. The DoD "ส่งตรงเวลา
  100%" (sent on time every time) needs a scheduled delivery, which is not built.

## How it is enforced

- **Domain tests.** Unit and fast-check property tests in `modules/analytics/src/domain` (95 %
  coverage gate; mutation testing nightly).
- **Store tests.** Testcontainers PostgreSQL 17 (`test/reporting-store.test.ts`): RLS isolation,
  the idempotent insert with one outbox event, the database CHECKs, and the audited
  acknowledgement.
- **Worker test.** Temporal test server (`apps/worker/test/reporting-workflows.test.ts`): a
  second run records nothing, a failing tenant is skipped, the schedule spec, and history replay.
- **API tests.** Authorization matrix and route inventory tests; `pnpm openapi:check` and
  `pnpm api-types:check` keep the contract and the console types in step.
- **MCP tests.** The sorted tool list, token passthrough and the prompt's rules.
- **Migration lint.** Squawk.

## Revisit triggers

- Reporting needs data that is not in the analytics warehouse (bookings from the Booking Engine,
  LINE conversations): split `modules/reporting`, reading analytics through a public port.
- The team acknowledges more than a third of anomalies as "not useful" over a month: tune the
  thresholds or the floors per metric. Track this once acknowledgement records a reason.
- The daily scan takes more than an hour: fan out one child workflow per tenant.
- A client's season breaks the weekly baseline (e.g. holidays): add a holiday calendar or a
  year-on-year baseline.
