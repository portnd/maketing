# 0017. Next.js + React + TypeScript + Tailwind + shadcn/ui, self-hosted as containers on AWS

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A17, §4.1; ENGINEERING_STANDARDS §5, §7 (Web Vitals budgets); ADR [0003](0003-fastify-zod-rest-openapi-3-1.md), [0010](0010-ecs-fargate-with-cloudfront-and-waf.md), [0013](0013-managed-oidc-idp-workos.md)

## Context

Two frontends: `apps/console` (agency staff: approvals queue, operations, Brand
Brain) and `apps/portal` (clients: dashboards, approvals, chat-based requests,
reports). Both are authenticated, data-heavy apps, Thai-first, with budgets
LCP < 2.5 s, INP < 200 ms, CLS < 0.1. They must stay inside the AWS perimeter
(ACTION_PLAN v1.1) and share types/schemas with the API.

## Decision

1. **Next.js** (App Router) with **React** and **TypeScript** (strict, same lint rules
   as backend) for both apps.
2. **Tailwind CSS** for styling and **shadcn/ui** (copied-in components built on
   accessible primitives) for the component base, in a shared UI package so Console
   and Portal stay consistent.
3. **Hosting:** Next.js standalone output in containers on **ECS Fargate** behind
   CloudFront + WAF (ADR 0010). Not hosted on Vercel or other third-party platforms.
4. The frontends call `apps/api` (`/v1`) using clients/types generated from the
   OpenAPI document or shared Zod schemas; they never access the database directly.
   Server-side code in Next.js holds no business logic.
5. Security: strict CSP (nonces), security headers, CSRF protection for cookie-based
   sessions, no tokens in `localStorage`.
6. i18n: Thai default, English supported; dates displayed in `Asia/Bangkok`.

## Alternatives considered

### Vercel-hosted Next.js

- **Pros:** zero-config hosting for every Next.js feature (ISR, image optimisation,
  edge middleware); preview deployments.
- **Cons:** another vendor processing authenticated client data outside our
  perimeter and IAM; separate security/audit model.
- **Why not chosen:** single security perimeter.

### React Router (Remix) framework mode

- **Pros:** web-standards data loading; simpler mental model than Server Components;
  straightforward self-hosting.
- **Cons:** smaller ecosystem than Next.js; fewer ready-made patterns/integrations.
- **Why not chosen:** ecosystem and hiring pool; close alternative.

### Vite + React SPA (static on S3/CloudFront)

- **Pros:** simplest build and hosting (static files); no Node server to run; fast dev loop.
- **Cons:** no server rendering for initial loads; auth/session handling and CSP
  nonces are harder; worse LCP on data-heavy first loads.
- **Why not chosen:** Next.js server rendering and middleware help with auth and
  Web Vitals; we accept running a Node server.

### Component libraries (MUI, Ant Design, Chakra)

- **Pros:** complete component sets out of the box.
- **Cons:** heavier runtime styling or harder deep customisation; theming toward
  each client brand is harder.
- **Why not chosen:** shadcn/ui gives owned, editable components with Tailwind.

## Consequences

### Positive

- Same language/types as the backend; one hiring profile.
- Mature ecosystem and patterns for authenticated dashboards.
- Data stays within AWS.

### Negative

- Self-hosting Next.js across multiple containers needs work for features Vercel
  provides implicitly: shared cache handler for ISR/data cache, image optimisation,
  and build-ID consistency across instances.
- Next.js major upgrades and App Router/Server Component semantics change often;
  upgrade cost is real.
- shadcn/ui components are copied into our repo: we own their maintenance and
  security fixes.

## How it is enforced

- Same CI gates as backend (format, lint strict-type-checked, typecheck, unit,
  coverage, build, Trivy); dependency-cruiser forbids frontend imports of
  `modules/*` internals or `platform/db`.
- Playwright E2E for key journeys (approval, reports) on staging.
- Web Vitals budgets: **no CI gate enforces them yet** — to add (e.g. Lighthouse CI
  against staging) before the Portal v1 release (W12).
- CSP/security headers asserted by E2E/integration tests.

## Revisit triggers

- Self-hosting cost/complexity of Next.js features exceeds their value → evaluate
  React Router or SPA.
- Web Vitals budgets cannot be met with Next.js after optimisation.
- A Next.js change makes self-hosting materially harder.
