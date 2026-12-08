# 0028. Data foundation: an analytics warehouse fed by scheduled syncs, and a credential vault

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §8.10, Sprint 7 items 1–4; ENGINEERING_STANDARDS §4, §5, §6; ADR
  [0006](0006-temporal-cloud-for-durable-workflows.md),
  [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md) decision 3

## Context

Agents must answer questions such as "which pages lost Google clicks this month and did bookings
follow?". ACTION_PLAN §8.10 settles the principles:

- **Read from a warehouse, write through the API.** Agents never call ad or analytics platforms
  to read. Scheduled workers copy the data into a tenant-scoped `analytics` schema, and agents
  read it from there with SQL, which avoids made-up numbers and rate limits.
- **A safe read path.** Agents read through designed views, under a read-only role, with a
  statement timeout and a row limit.
- **Clients own their accounts.** They grant the agency access and can revoke it at any time.
  Client credentials are encrypted per tenant, decrypted only in the worker, never logged, and
  never put in a prompt.

DigitalOcean has no KMS or managed secrets service (ADR 0026), so ADR 0026 decision 3 chose
envelope encryption in PostgreSQL. This ADR settles how it works, together with the warehouse
shape, how the sync runs and the agents' read path.

The first sources are Google Search Console, GA4 and Meta Ads insights (Sprint 7 item 2).

## Decision

### 1. Warehouse: schema `analytics`, one fact table per source, daily grain

- **Connections.** `analytics.connections` holds one row per tenant, brand, provider and
  external account (a Search Console property, a GA4 property, a Meta ad account).
  - **Status:** `active`, `paused`, `needs_attention` (the provider refused our access) or
    `revoked`.
  - **Progress:** how far it has synced (`synced_through` date) and its last error.
- **Fact tables.**
  - Each source's facts live in their own table, e.g. `analytics.search_console_daily`, at daily
    grain with the provider's own dimensions.
  - Each row has a natural unique key. Every write is an upsert on that key, so re-running any
    window is idempotent.
- **Units.**
  - Values are stored as the provider reports them.
  - Money is an integer in minor units plus a currency.
  - Ratios such as CTR are computed in views, never stored.
- **Search Console site totals** (amendment, 2026-12-08, migration 0053). Google leaves
  anonymised queries (rare searches it withholds for privacy) out of every row grouped by query,
  so summing `search_console_daily` undercounts a site. On 2026-12-08 je.co.th showed 443
  impressions and 3 clicks in Search Console for 10 Nov – 7 Dec, while its query rows summed to
  85 impressions and 0 clicks.
  - Each window therefore also asks for the property's totals grouped by date alone. These go to
    `analytics.search_console_site_daily`, one row per connection and day, replaced with the
    window like the query rows.
  - Site-level numbers read the totals: `analytics_read.marketing_daily`, so the research
    baseline and marketing daily, and the weekly summary's and anomaly detection's daily totals.
    A day without a synced total falls back to its query rows' sum, a floor.
  - Query-level reports keep reading `search_console_daily`: rankings, page two, owned audience
    and growth signals.
  - The migration restarts every Search Console backfill (`synced_through` back to NULL), so the
    following hourly runs fill the totals for the whole 16-month history.
- **Lineage.** Every fact row records the sync run that last wrote it.
- **Tenancy.** Every table has `tenant_id`, FORCE RLS and the usual `agency_app` policies.
- **Erasure.** Facts are aggregates without personal data (Search Console queries are search
  terms, not people), recorded in `docs/data-catalog.md`. Deleting a connection deletes its facts
  (offboarding).

### 2. Sync: one hourly schedule, a durable workflow per connection

- **Schedule.** A Temporal Schedule starts `syncDueConnections` every hour. It starts one child
  workflow per due connection with the id `analytics-sync-<connectionId>`. A connection never
  syncs twice at once, and an overlapping start reuses the running workflow.
- **Windows.** Each sync plans its date windows (pure domain code, unit and property tested):
  - **Incremental:** from `synced_through + 1` to the provider's settled date. Search Console
    lags about 3 days, so it is settled through today minus 3 days, in Pacific time.
  - **Re-pull:** the last few settled days are re-pulled every run, because providers revise
    recent data. Search Console re-pulls 4 days and Meta re-pulls 28 days (its attribution
    window).
  - **Backfill:** a new connection walks back to the provider's history limit (16 months for
    Search Console) in 7-day chunks. It resumes after a failure because `synced_through` only
    advances after a chunk commits.
  - **Empty history filled in later** (amendment, 2026-12-02): a newly verified Search Console
    property reports nothing for about a day, then Google fills in its whole history at once.
    Without a check, those days would stay empty forever, because only the last 4 days are
    re-pulled. The rule:
    - **Before planning:** while a connection has never written a row
      (`connections.data_seen_at` is NULL), the sync asks for one row over the days it has
      already synced.
    - **If Google now has data:** `synced_through` resets to NULL and the backfill starts again.
    - **Cost:** one single-row request per run, and only until the first row arrives.
    - **If the check fails:** nothing changes. The window fetches report any real problem.
- **Activities.** One activity syncs one window. It fetches every page from the provider, upserts
  the rows in one transaction, records a `sync_runs` row and advances `synced_through`.
- **Failures.**
  - **Retried with backoff:** provider throttling and quota (`RATE_LIMITED`) and outages
    (`DEPENDENCY_UNAVAILABLE`). Quota retries start at 15 minutes, as Google asks.
  - **Not retried:** the provider refusing our access (401/403). The connection becomes
    `needs_attention` and is skipped until someone fixes the access.
- **Rate limits.** Each connector paces its own requests under the provider's published limits
  (Search Console allows 1,200 per minute per site). A sync makes at most a few requests per
  window.

### 3. Access: clients grant the agency, they keep ownership

- **Google (Search Console, GA4).**
  - The agency uses one Google Cloud service account. Each client adds its email as a
    restricted or read-only user on their own Search Console property and GA4 property, and
    can remove it at any time.
  - The worker authenticates with the OAuth 2.0 JWT bearer flow: an RS256 assertion signed with
    the service account key, scope `webmasters.readonly` and `analytics.readonly`.
  - The service account key is a platform secret in the worker's configuration, never in the
    database, never in the API.
  - No OAuth consent screen, Google app verification or per-client refresh token is needed.
- **Meta.**
  - The client's Business Manager grants partner access to the agency's Business Manager.
  - A System User token, scoped to that client's assets, is stored per tenant in the vault
    (decision 4).
  - Read (`ads_read`) and write (`ads_management`) tokens are separate credentials.

### 4. Credential vault: per-tenant envelope encryption the API can write but not read

The vault is `platform/vault` plus the table `vault.credentials` (tenant-scoped, FORCE RLS).

- **Encryption.** Each secret gets a fresh 256-bit data key and is encrypted with AES-256-GCM.
- **Associated data (AAD).** The AAD binds the ciphertext to its row: tenant, credential id,
  provider and purpose. A ciphertext copied to another row or tenant fails to decrypt.
- **Key wrapping.**
  - The data key is wrapped with the vault's RSA-OAEP-256 public key (3072-bit), identified by a
    key id.
  - The API and the console hold only public keys. They can store a credential but can never read
    one back.
  - Only the worker holds the private keys, and it is the only process that decrypts.
- **Rotation.**
  - **Vault key:** add a new key pair. New writes use the active key id. A re-wrap job moves
    existing data keys to the new key, and the old private key is removed after re-wrapping.
  - **Provider credential:** each one records `rotate_after` (90 days). Sentinel will alert on
    overdue credentials.
- **Revocation.** Setting `revoked_at` makes the vault refuse to decrypt. The provider-side
  revocation steps are in the runbook in `docs/runbooks/credential-revocation.md`.
- **Audit.** Every decrypt appends an audit event (`credential.decrypted`) with the credential
  id, the purpose and the workflow that asked. It never contains the secret.
- **Hygiene.**
  - Plaintext exists only in worker memory, inside the activity that uses it.
  - It is wrapped in `Secret` (redacted from logs and JSON).
  - It is never written to logs, prompts or third-party systems.

### 5. Agents' read path: views, a read-only role, limits

- **Views.** Schema `analytics_read` holds views designed for questions, e.g.
  `search_console_daily` and later `marketing_daily`, which joins sources by brand and date.
- **Permissions apply through the views.**
  - The views are `security_invoker`: they run with the reader's own privileges.
  - The tables' RLS policies for the reader apply through the views. A view owned by the schema
    owner would bypass the reader's policies, or see nothing under FORCE RLS.
- **Role.** `agency_agent_reader` may:
  - `SELECT` from `analytics_read`;
  - `SELECT` the `analytics` fact tables and the non-secret columns of `connections` that those
    views read, scoped to the tenant by RLS;
  - execute `analytics.enter_agent_scope(tenant)` and `analytics.agent_tenant_id()` (the sealed
    scope below).

  It has nothing else: no writes, and no access to `vault`, `sync_runs`, `anomalies`, `core` or
  other modules.

- **Sealed tenant scope** (amendment, 2026-12-02, migration 0024). The reader's policies used
  to compare `tenant_id` with `core.current_tenant_id()`, which reads the setting
  `app.tenant_id`. Every role may call `set_config`, so one agent-written `SELECT` could point
  that setting at another tenant and read its facts in the same statement. The tenant isolation
  suite found this.
  - **Seal.** `analytics.enter_agent_scope(tenant)` records the tenant for the current
    transaction id in `analytics.agent_scopes`. No role has any privilege on that table; only the
    two `SECURITY DEFINER` functions reach it.
  - **Policies.** The reader's policies compare `tenant_id` with
    `(SELECT analytics.agent_tenant_id())`, the sealed tenant of this transaction or NULL. They
    never read `app.tenant_id`.
  - **Once per transaction.** A second `enter_agent_scope` in the same transaction is refused,
    and entering writes a row, so it also fails once the transaction is `READ ONLY`.
  - **Expiry.** Rows older than an hour are deleted on the next entry.
  - **Why not revoke `set_config`.** That needs a superuser, which managed PostgreSQL does not
    give us, and the other roles need it.

- **Query runner.** `@agency-os/analytics` runs agent SQL:
  - in a transaction that first enters the sealed scope, then turns `READ ONLY`, as that role;
  - with `statement_timeout` at 5 s;
  - wrapped so at most 1,000 rows come back;
  - after a guard rejects anything but a single `SELECT`/`WITH` statement. The guard is defence in
    depth: the role is the real boundary.
- **The marketing analyst** (amendment, 2026-12-02) is the first agent on this path. It works
  in two model calls with our code between them:
  1. The model writes one query.
  2. Our code checks that the query filters on the brand, then runs it through the query runner
     (at most 200 rows).
  3. The model answers from the rows only and lists every number it states.

  Two safeguards:
  - **One retry:** a failed query is retried once, with our own explanation of the failure.
  - **Untrusted input:** the question and the result rows travel as untrusted documents.
    Search terms come from strangers, so they can carry instructions.

- **Evals.** `pnpm --filter @agency-os/analytics eval` runs the analyst against a real
  PostgreSQL with the migrations applied, as `agency_agent_reader`.
  - **Fixture:** a fictional brand. A second brand in the same tenant has ten times its numbers,
    so a missing brand filter shows in every total.
  - **51 golden cases:**
    - totals, ratios, rankings and period comparisons across Search Console and GA4;
    - questions in English;
    - refusals: personal data, writes, other brands, forecasts;
    - periods with no data;
    - a planted search term that gives orders.
  - **Expected numbers:** computed from the fixture in plain code. A unit test keeps the dataset
    and the fixture equal.
  - **Gate:** at least 90 % overall, and 100 % on refusals and injection.
  - **First run** (2026-12-02): 51/51, USD 0.40.

### 6. Delivery order

1. Schema, vault, Search Console connector, sync workflows, read path: Sprint 7, first.
2. GA4 Data API connector (`runReport`).
3. Meta Ads insights connector (Graph API, `ads_read` token from the vault).
   - **Built 2026-12-02** (migration 0017, `analytics.meta_ads_daily`). Insights at
     `level=campaign`, `time_increment=1`, Graph API v23.0, cursor paging, UTC days. Each sync
     re-pulls the last 28 settled days, because Meta revises results inside its attribution
     window. Leads and purchases come from the aggregate `lead` and `purchase` action types;
     spend and purchase value are stored in the currency's minor unit.
   - **Token path.** The console sends the System User token once, over HTTPS. The API seals it
     with the vault's public key in the same transaction as the connection, and never returns
     it. The worker opens it per sync window, inside the tenant's scope, and every open is
     audited (`vault.credential_decrypted`).
   - **Graph errors.** Code 190 (bad or expired token) and codes 10 and 200–299 (no permission)
     mark the connection `needs_attention`. Throttling codes (4, 17, 32, 613, 80000, 80003, 80004, 80014) and HTTP 429 retry
     later.

Each connector ships with contract tests against recorded provider responses (MSW-style local
fixtures) and a scheduled smoke test against the real API in staging (ENGINEERING_STANDARDS §6).

## Alternatives considered

- **Agents call provider APIs directly as tools:**
  - **Why not chosen:** rate limits, ToS risk, no cross-source joins, invented arithmetic, large
    prompts, no history.
- **A third-party data pipeline (Fivetran, Airbyte Cloud, Supermetrics):**
  - **Why not chosen:** client tokens and data would sit with another vendor (risk R11), with a
    per-connector cost and lock-in. Airbyte self-hosted is too heavy to operate alone today.
- **Per-client Google OAuth (refresh tokens):**
  - **Why not chosen:** it needs a verified OAuth app with restricted-scope review and stores a
    refresh token per client. The service-account grant gives the same "client owns and can
    revoke" property with no stored client secret.
- **Symmetric key wrapping (AES-KW) with the key in the API and the worker:**
  - **Why not chosen:** a compromised API could then decrypt every credential. With public-key
    wrapping, the API can only write.
- **One table for all providers' facts (entity–attribute–value):**
  - **Why not chosen:** it loses types, constraints and fast SQL. Each provider's dimensions are
    different and stable.

## Consequences

- **Positive:**
  - agents get one place, SQL, to answer cross-source questions, with history;
  - clients keep ownership of their accounts and can revoke access at any time;
  - API compromise does not expose credentials;
  - syncs are idempotent, resumable and observable (`sync_runs`).
- **Negative:**
  - the warehouse is behind real time by the sync interval plus provider lag (hours to days),
    which is acceptable for marketing analysis;
  - another schedule and more tables to operate;
  - the vault's private keys are a high-value secret in the worker's configuration (SOPS in stage
    1, the server's mode-600 `.env` in stage 0).
- **Stage 0:**
  - the service account key and the vault keys live only in the server's `.env`;
  - client data must not be connected until the stage 0 checklist is complete (ADR 0026
    amendment).

## Revisit triggers

- Data volume makes PostgreSQL facts slow (consider partitioning by month, then a columnar store).
- A provider removes its service-account access path.
- Moving to AWS: wrap data keys with KMS instead of RSA, behind the same vault interface.
