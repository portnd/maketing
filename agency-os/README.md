# Agency OS

Core system of an AI-native marketing agency. Enterprise grade by default — see
[`../ENGINEERING_STANDARDS.md`](../ENGINEERING_STANDARDS.md) (mandatory) and
[`../ACTION_PLAN.md`](../ACTION_PLAN.md) (plan, decisions, status). Architectural decisions
live in [`docs/adr/`](docs/adr/README.md).

## Layout

| Path                     | What it is                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `platform/kernel`        | Shared kernel: `Result`, error catalog, branded ids, `Clock`, UUIDv7                          |
| `platform/config`        | Typed, fail-fast configuration; `Secret` redaction                                            |
| `platform/observability` | JSON logging with PII/secret redaction, request context, OpenTelemetry                        |
| `platform/db`            | SQL-first migrations + runner, Kysely access, `withAccessScope` (RLS), tenant isolation suite |
| `platform/audit`         | Tamper-evident audit log (per-tenant SHA-256 hash chain)                                      |
| `platform/outbox`        | Transactional outbox: enqueue with the business change; relay with leases, backoff, DLQ       |
| `platform/cost-ledger`   | AI/generation/API spend ledger and fail-closed monthly budget guard (Bangkok months)          |
| `platform/agent-runtime` | The only path to models: tier routing, embeddings, budget guard, cost ledger, tracing         |
| `platform/evals`         | LLM eval harness: golden datasets, graded runs, thresholds, reports                           |
| `platform/testing`       | Test doubles and PostgreSQL Testcontainers fixtures (dev only)                                |
| `modules/approvals`      | Human-in-the-loop approval gates (domain / application / infrastructure layers)               |
| `apps/api`               | Fastify HTTP API: OpenAPI 3.1 (`openapi.json`), OIDC JWT auth, deny-by-default authorization  |
| `modules/brand-brain`    | Brands, documents, pgvector retrieval, versioned brand profiles, claims checker               |
| `apps/worker`            | Temporal worker (approval-gate workflow, activities) + outbox relay                           |
| `infra/terraform`        | AWS landing zone (Organizations, SCPs, CloudTrail, GuardDuty, Security Hub, Config, SSO)      |
| `docs/adr`               | Architecture Decision Records 0001–0022                                                       |

## Prerequisites

- Node.js 24 (`nvm use` reads `.nvmrc`), pnpm via Corepack (`corepack enable pnpm`)
- Docker (local stack and integration tests)

## Run locally

```bash
pnpm install
cp .env.example .env            # local-only values
pnpm dev:up                     # Postgres 17 + pgvector :55432, Valkey :56379, Temporal :57233 (UI :58233)
pnpm db:migrate                 # needs DATABASE_MIGRATOR_URL (see .env.example)
pnpm db:dev-app-role            # unprivileged login role for the API
pnpm db:dev-relay-role          # outbox relay login role for the worker
pnpm build && pnpm --filter @agency-os/api start
```

Ports bind to `127.0.0.1` only and are offset so they never clash with other local databases.

### Everything in Docker, with hot reload

```bash
pnpm dev:app      # dependencies + API, worker and Ops Console (first start installs packages)
pnpm dev:logs     # follow the API, worker and console logs
pnpm dev:down     # stop everything (data stays in the volumes)
```

- Ops Console: http://localhost:53000. Sign in as `e2e-owner` / `e2e-password-local-only` (the
  development realm, `infra/dev/keycloak`). Use Chrome or Firefox: they resolve
  `keycloak.localhost`, the name the containers also use for Keycloak. Safari needs
  `127.0.0.1 keycloak.localhost` in `/etc/hosts`.
- API: http://localhost:58080. Temporal UI: http://localhost:58233.
- Saving a file reloads what uses it: console pages in about a second, and the API and worker
  restart (`tsx watch`), including after changes in `modules/` and `platform/`.
- After changing dependencies (`pnpm-lock.yaml`), run `pnpm dev:app` again.
- AI features (search, profile drafts) need model keys: put `ANTHROPIC_API_KEY` and
  `VOYAGE_API_KEY` in `.env.dev` (gitignored; the dev containers read only this file).
- Booking customer data (ADR 0032) is encrypted with keys from `.env.dev`. Without them the
  customer routes fail closed. Create local keys once:

  ```bash
  printf 'BOOKING_DATA_KEYS=dev-1:%s\nBOOKING_DATA_ACTIVE_KEY_ID=dev-1\nBOOKING_LOOKUP_KEY=%s\n' \
    "$(openssl rand -base64 32)" "$(openssl rand -base64 32)" >> .env.dev
  ```

- Search Console and GA4 syncs use the dev-only service account
  `agency-os-sync-dev@agency-os-516418.iam.gserviceaccount.com`. Its key never goes into Git.
  To set it up on a new machine:
  1. Make a key pair:

     ```bash
     mkdir -m 700 .secrets
     openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=agency-os-sync-dev \
       -keyout .secrets/key.pem -out .secrets/cert.pem
     ```

  2. Upload `cert.pem` in the Cloud console: Service accounts > `agency-os-sync-dev` > Keys >
     Upload existing key.
  3. Write `.secrets/google-service-account.dev.json` from the private key and the key id
     Google shows. Use the format in `infra/internal/README.md`.
  4. Delete the two `.pem` files.
  5. Add these two lines to `.env.dev`:

     ```bash
     GOOGLE_SERVICE_ACCOUNT_KEY_FILE=/repo/.secrets/google-service-account.dev.json
     GOOGLE_SERVICE_ACCOUNT_EMAIL=agency-os-sync-dev@agency-os-516418.iam.gserviceaccount.com
     ```

  Test sites grant read access to this account only, never to the production one.

- The end-to-end tests (`pnpm test:e2e`) start their own API and console on the same ports: run
  `pnpm dev:down` first, then `pnpm dev:up`.

## Client Portal: how clients sign in

The Client Portal (ADR 0039) is part of the console, at `/portal`. Clients use the same address
and the same Keycloak sign-in as the agency team (stage 0: `https://app.agency.how.co.th`):

1. The agency creates the client's account in Keycloak (realm `agency-os`). On first sign-in the
   client sets a password and an authenticator app (TOTP is required for every account).
2. The agency links the account to the client's tenant with a client role in `core.memberships`
   (`client_admin`, `client_approver` or `client_viewer`), as
   `infra/internal/provision-founder.sql` does for the founder.
3. After sign-in, a user with a client role lands in the portal: home, approvals, bookings and
   reports, as far as the role allows. The console sends client roles back to the portal.

The API decides what each role may see or do; the portal only hides what it would refuse (it reads
each membership's `permissions` from `GET /v1/me`). Agency staff open the portal from
"มุมมองลูกค้า" and see it with their own permissions. Locally, sign in as `e2e-client` /
`e2e-password-local-only` (the client approver of the `e2e` tenant once `pnpm test:e2e` has
prepared it).

## Ask Agency OS from Claude (MCP)

`apps/mcp` lets AI clients read a brand's marketing data (ADR 0029). It has five read-only tools,
all calling the API with your own sign-in:

- workspaces
- brands
- data connections
- daily Search Console + GA4 totals
- SEO page-two terms

| Environment            | MCP URL                            |
| ---------------------- | ---------------------------------- |
| Local (`pnpm dev:app`) | `http://localhost:58090/mcp`       |
| Stage 0                | `https://mcp.agency.how.co.th/mcp` |

Sign-in is OAuth 2.1 with PKCE through Keycloak, as the public client `agency-os-mcp`:

- **Claude Code:**
  `claude mcp add --transport http agency-os https://mcp.agency.how.co.th/mcp --client-id agency-os-mcp`
  Then run `/mcp` to sign in.
- **claude.ai or Claude Desktop:** add a custom connector with that URL. Under advanced settings,
  set the OAuth client ID to `agency-os-mcp`.

Anonymous dynamic client registration is off by design: a client must use that client ID.

## Container image

`docker build --target api -t agency-os-api .` builds the API image, which also runs the migrator
(`node_modules/@agency-os/db/dist/cli/migrate-main.js`); `--target worker` builds the worker.
Both are distroless and run as UID 65532.

## Quality gates

`pnpm verify` runs everything CI runs locally: format, lint (typescript-eslint strict), dependency
boundaries (dependency-cruiser), migration lint (Squawk), typecheck, all tests with coverage
thresholds, generated-types and API-contract drift checks and build. CI (`../.github/workflows/`)
adds hadolint + Trivy image scan, gitleaks, OSV, Semgrep (community + `.semgrep/` project rules),
Checkov, CodeQL, OpenAPI breaking-change detection on PRs (oasdiff) (an intentional break is listed, one oasdiff message per line, in `apps/api/openapi-breaking-allowlist.txt` and reviewed in its PR) and nightly mutation testing
(`pnpm test:mutation`, Stryker, break threshold 80).

Integration tests start their own PostgreSQL container — no local stack needed for `pnpm test`.

`pnpm evals` runs the golden LLM evals against the real model and fails when a suite misses its
threshold. They are not a CI gate (ADR 0030): run them, or the `llm-evals` workflow
(`gh workflow run llm-evals.yml -f suites=all`), before turning a server-side agent on or after
changing a prompt, a dataset or the agent runtime. The suites: the Brand Brain claims checker (60 cases), the answer agent (65 cases) and the profile
extractor (50 cases), in parallel. It needs `ANTHROPIC_API_KEY` and costs about USD 2.50;
`EVAL_MAX_USD` caps the claims and answer suites (default 2 each), `EVAL_PROFILE_MAX_USD` the
profile suite (default 6).
Reports go to `reports/evals/`. Dataset integrity and the graders are checked in the normal test
run without calling any model. CI runs the evals on `main` and on pull requests that touch agents,
prompts, the runtime, the harness, datasets or dependencies.

The API serves Brand Brain under `/v1/tenants/{tenantId}/brands` (brands, documents, PDPA erasure,
search, profile drafts and approval; ADR 0024). `POST …/profile-extractions` asks the worker to
draft a profile with AI (ADR 0025); the worker needs `ANTHROPIC_API_KEY` for that. Testimonials
are redacted of contact and identity numbers when they are added. Search embeds the query on the request path, so
the API needs `VOYAGE_API_KEY` too (required in production).

`pnpm demo` runs Brand Brain end to end on a fictional brand (`apps/demo/src/mock-brand.ts`) in a
throwaway PostgreSQL container and writes `reports/demo/brand-brain-demo.html`: ingestion,
retrieval, the AI-drafted and human-approved brand profile, grounded answers to customer
questions, claims checks, cost ledger and audit trail. Keys are read from the environment or
`.env.local` (git-ignored). Without `ANTHROPIC_API_KEY` the Claude steps are reported as skipped;
without `VOYAGE_API_KEY`, or with `DEMO_EMBEDDINGS=local`, embeddings use the offline
`local-hash-v1` model. `DEMO_MAX_USD` (default 3) is the demo tenant's hard budget. A full run
with Claude costs about USD 0.22. A Voyage account without a payment method is limited to 3
requests a minute, which the demo exceeds.

Every agent call also passes a repetition check: output that matches its schema but loops on a
phrase (8 or more back-to-back repeats) is rejected as a retryable `MODEL_OUTPUT_INVALID`.

Brand Brain embeddings need `VOYAGE_API_KEY` in the worker's environment (ADR 0023). Without it,
the worker starts but marks new documents failed with reason `CONFIG_INVALID`.

## Database changes

1. Add `platform/db/migrations/NNNN_description.sql` (forward-only; never edit an applied file).
2. Every tenant table gets `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY` and a policy — the
   isolation suite fails otherwise.
3. `pnpm lint:migrations`, then `pnpm db:codegen` and commit the regenerated types.
