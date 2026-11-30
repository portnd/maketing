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
| `platform/testing`       | Test doubles and PostgreSQL Testcontainers fixtures (dev only)                                |
| `apps/api`               | Fastify HTTP API: OpenAPI 3.1, OIDC JWT auth, deny-by-default authorization                   |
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
pnpm build && pnpm --filter @agency-os/api start
```

Ports bind to `127.0.0.1` only and are offset so they never clash with other local databases.

## Quality gates

`pnpm verify` runs everything CI runs locally: format, lint (typescript-eslint strict), dependency
boundaries (dependency-cruiser), migration lint (Squawk), typecheck, all tests with coverage
thresholds, generated-types drift check and build. CI (`.github/workflows/ci.yml`) adds gitleaks,
OSV, Trivy, Semgrep, Checkov and CodeQL.

Integration tests start their own PostgreSQL container — no local stack needed for `pnpm test`.

## Database changes

1. Add `platform/db/migrations/NNNN_description.sql` (forward-only; never edit an applied file).
2. Every tenant table gets `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY` and a policy — the
   isolation suite fails otherwise.
3. `pnpm lint:migrations`, then `pnpm db:codegen` and commit the regenerated types.
