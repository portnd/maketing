# Architecture Decision Records

Architecture decisions for Agency OS, in [MADR](https://adr.github.io/madr/) style.
Source decisions: `ACTION_PLAN.md` §2.2 (A1–A22). Rules: `ENGINEERING_STANDARDS.md`
(any deviation from it needs an ADR approved before merge).

## How to use

- Copy [`0000-template.md`](0000-template.md) to `NNNN-kebab-case-title.md` using the
  next free number. Numbers are never reused.
- Open it as **Proposed** in a PR; merge as **Accepted** after approval.
- Accepted ADRs are not rewritten. To change a decision, add a new ADR that
  supersedes the old one and set the old one's status to `Superseded by NNNN`.
- Anything not verified is marked **TO VERIFY** with an owner and target week.
- Add the new row to the index below in the same PR.

## Index

| #                                                                                | Title                                                                                                        | Status                                          | Date       |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ---------- |
| [0001](0001-typescript-on-nodejs-24-lts.md)                                      | TypeScript on Node.js 24 LTS for the whole system; Python only for the ML service                            | Accepted                                        | 2026-12-01 |
| [0002](0002-modular-monolith-hexagonal-bounded-contexts.md)                      | Modular monolith with hexagonal modules per bounded context                                                  | Accepted                                        | 2026-12-01 |
| [0003](0003-fastify-zod-rest-openapi-3-1.md)                                     | Fastify + Zod, versioned REST with OpenAPI 3.1                                                               | Accepted                                        | 2026-12-01 |
| [0004](0004-aurora-postgresql-with-pgvector-and-rls.md)                          | Aurora PostgreSQL 17 with pgvector, schema per bounded context, FORCE RLS                                    | Accepted; hosting superseded for stage 1 (0026) | 2026-12-01 |
| [0005](0005-sql-first-migrations-and-kysely.md)                                  | SQL-first forward-only migrations with an in-house runner; Kysely with generated types                       | Accepted                                        | 2026-12-01 |
| [0006](0006-temporal-cloud-for-durable-workflows.md)                             | Temporal (Temporal Cloud) for durable workflows                                                              | Accepted                                        | 2026-12-01 |
| [0007](0007-valkey-on-elasticache-for-cache-rate-limit-locks.md)                 | Valkey on Amazon ElastiCache for cache, rate limiting and short-lived locks                                  | Accepted; hosting superseded for stage 1 (0026) | 2026-12-01 |
| [0008](0008-aws-region-thailand-with-singapore-fallback.md)                      | AWS as the single cloud; Thailand region preferred, Singapore as fallback                                    | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0009](0009-aws-organizations-control-tower-account-structure.md)                | AWS Organizations + Control Tower multi-account structure with IAM Identity Center                           | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0010](0010-ecs-fargate-with-cloudfront-and-waf.md)                              | ECS on Fargate for all services, fronted by CloudFront + AWS WAF                                             | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0011](0011-terraform-infrastructure-as-code.md)                                 | Terraform for infrastructure as code (kept OpenTofu-compatible)                                              | Accepted                                        | 2026-12-01 |
| [0012](0012-s3-and-cloudfront-with-kms-for-storage.md)                           | Amazon S3 + CloudFront with KMS encryption for object storage                                                | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0013](0013-managed-oidc-idp-workos.md)                                          | Managed OIDC identity provider (WorkOS by default, compared with Auth0)                                      | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0014](0014-secrets-manager-and-kms-envelope-encryption.md)                      | AWS Secrets Manager for secrets; KMS envelope encryption for sensitive data                                  | Superseded for stage 1 (0026)                   | 2026-12-01 |
| [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md) | Claude via the Anthropic API with model routing; Amazon Bedrock as fallback                                  | Accepted                                        | 2026-12-01 |
| [0016](0016-provider-abstraction-for-creative-generation.md)                     | Provider abstraction for image, video and voice generation; providers chosen by bake-off                     | Accepted                                        | 2026-12-01 |
| [0017](0017-nextjs-react-tailwind-shadcn-frontend.md)                            | Next.js + React + TypeScript + Tailwind + shadcn/ui, self-hosted as containers on AWS                        | Accepted                                        | 2026-12-01 |
| [0018](0018-opentelemetry-sentry-langfuse-observability.md)                      | OpenTelemetry for instrumentation; Sentry for errors; self-hosted Langfuse for LLM tracing                   | Accepted (backend vendor deferred)              | 2026-12-01 |
| [0019](0019-testing-stack.md)                                                    | Testing stack: Vitest, Testcontainers, Playwright, fast-check, Stryker, k6 and an LLM eval harness           | Accepted                                        | 2026-12-01 |
| [0020](0020-quality-and-security-tooling.md)                                     | Quality and security tooling enforced in CI                                                                  | Accepted                                        | 2026-12-01 |
| [0021](0021-pnpm-turborepo-monorepo-on-github.md)                                | pnpm + Turborepo monorepo on GitHub                                                                          | Accepted                                        | 2026-12-01 |
| [0022](0022-no-n8n-in-production.md)                                             | No n8n (or other low-code automation platforms) in the production system                                     | Accepted                                        | 2026-12-01 |
| [0023](0023-voyage-ai-embeddings-for-brand-brain-retrieval.md)                   | Voyage AI `voyage-4` embeddings (1024-d) in pgvector for Brand Brain retrieval                               | Accepted                                        | 2026-12-01 |
| [0024](0024-brand-brain-http-api-authorization-and-erasure.md)                   | Brand Brain HTTP API: permissions, PDPA erasure and answer evals                                             | Accepted                                        | 2026-12-01 |
| [0025](0025-ai-profile-extraction-jobs-and-testimonial-redaction.md)             | AI profile extraction as background jobs, and testimonial redaction at ingest                                | Accepted                                        | 2026-12-01 |
| [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md)       | Stage 1 platform on DigitalOcean, with a self-hosted Keycloak identity provider                              | Accepted                                        | 2026-12-01 |
| [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md)                     | Ops Console as a Next.js backend-for-frontend; tokens stay on the server, sessions in Valkey                 | Accepted                                        | 2026-12-01 |
| [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md)         | Data foundation: analytics warehouse fed by scheduled syncs; credential vault the API can write but not read | Accepted                                        | 2026-12-01 |
| [0029](0029-mcp-connector-read-only-over-the-api.md)                             | MCP connector, phase 1: read-only tools over the existing API                                                | Accepted; phase 2 in 0030                       | 2026-12-02 |
| [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md)                       | Agent chat over MCP as the reasoning layer; server-side model calls optional                                 | Accepted; amends 0015, 0019, 0025               | 2026-12-02 |
| [0031](0031-onboarding-data-readiness.md)                                        | Client onboarding, phase 1: a data requirement registry in code and a readiness score                        | Accepted                                        | 2026-12-02 |
| [0032](0032-booking-engine.md)                                                   | Booking Engine v1: no double booking in the database, encrypted customers, reminders as events               | Accepted                                        | 2026-12-02 |
| [0033](0033-web-engine-design-directions-site-workspaces-and-hosting-targets.md) | Web Engine: design directions as data, one site workspace per brand, pluggable hosting targets               | Proposed                                        | 2026-12-02 |
| [0034](0034-reporting-engine.md)                                                 | Reporting Engine v1: deterministic weekly summary and anomaly detection, written up in agent chat            | Accepted                                        | 2026-12-02 |
| [0036](0036-b2b-pipeline.md)                                                     | B2B Pipeline v1: records and rules in Agency OS, drafting in chat, approval and sending by a person          | Accepted                                        | 2026-12-02 |

## Open verification items (from the ADRs above)

| Item                                                                                                                                                                                                                    | ADR                                | Target                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------- |
| Service availability in `ap-southeast-7` vs `ap-southeast-1` (Aurora PG 17 + pgvector, ElastiCache Valkey, ECS Fargate, WAF, Bedrock with Claude models, RDS Proxy, Control Tower and security services, region opt-in) | 0008, 0004, 0007, 0009, 0010, 0015 | W0                    |
| Temporal Cloud region near Thailand, private connectivity, DPA                                                                                                                                                          | 0006                               | W0                    |
| WorkOS data hosting region, DPA, MFA enforcement, SCIM, pricing; Auth0 regional options; Cognito SCIM support                                                                                                           | 0013                               | W0–W1                 |
| Bedrock availability/quotas/feature parity for Claude Opus 5.5 / Sonnet 5.5 / Haiku 5.5; evaluate Claude Platform on AWS as fallback path                                                                               | 0015                               | W0                    |
| RDS Proxy pinning behaviour with transaction-local `set_config`                                                                                                                                                         | 0004                               | W1                    |
| Observability backend choice (Datadog vs Grafana Cloud) — follow-up ADR                                                                                                                                                 | 0018                               | W1–W2                 |
| Langfuse self-hosting dependencies                                                                                                                                                                                      | 0018                               | at setup              |
| Web Vitals CI gate (none yet)                                                                                                                                                                                           | 0017                               | before W12            |
| OpenAPI breaking-change detection tool                                                                                                                                                                                  | 0003                               | W1                    |
| Private package registry for `@agency-os/site-kit`                                                                                                                                                                      | 0033                               | Web sprint 1          |
| GitHub App minimum permissions for per-site repositories; App Platform app/custom-domain limits and cost per site; Cloudflare custom hostname cost                                                                      | 0033                               | Web sprint 2          |
| Corepack bundling in future Node.js majors                                                                                                                                                                              | 0021                               | next Node LTS upgrade |
