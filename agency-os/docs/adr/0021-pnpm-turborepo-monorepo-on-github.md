# 0021. pnpm + Turborepo monorepo on GitHub

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A21, §4.2; ENGINEERING_STANDARDS §8; ADR [0001](0001-typescript-on-nodejs-24-lts.md), [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0020](0020-quality-and-security-tooling.md)

## Context

Apps, modules, platform packages, evals, infra and docs change together and share
types. We want atomic changes across packages, one CI definition, fast incremental
builds/tests, strict dependency hygiene, and a host with branch protection,
CODEOWNERS and strong security features.

## Decision

1. **Monorepo** `agency-os/` with workspaces `apps/*`, `modules/*`, `platform/*`
   (`pnpm-workspace.yaml`); `services/ml` (Python) has its own toolchain inside the repo.
2. **pnpm 12.x**, pinned exactly via the root `package.json` `packageManager` field
   and activated with **Corepack**. Workspace settings: `saveExact`, `engineStrict`,
   `strictPeerDependencies`, `minimumReleaseAge` (3 days).
3. **Turborepo** orchestrates `build`, `typecheck`, `test`, `test:coverage` with
   declared inputs/outputs for caching (`turbo.json`). Remote cache only if it can be
   kept within our controls (decision deferred; local/CI cache first).
4. **GitHub** hosts the repo: branch protection on `main` (required checks, linear
   history, no force-push), **CODEOWNERS** (≥ 2 approvals for auth, RLS, secrets,
   money and migrations), required signed commits if feasible, secret scanning and
   Dependabot alerts on, GitHub Actions for CI with SHA-pinned actions and OIDC to AWS.
5. Trunk-based development with short-lived branches and Conventional Commits.

## Alternatives considered

### npm or Yarn workspaces

- **Pros:** npm is built in; Yarn (Berry) has Plug'n'Play and constraints.
- **Cons:** npm's hoisting allows phantom dependencies; Yarn PnP compatibility
  friction with some tools.
- **Why not chosen:** pnpm's strict, content-addressed `node_modules` prevents
  undeclared dependencies and is fast and disk-efficient.

### Nx instead of Turborepo

- **Pros:** richer project graph, generators, module-boundary lint rules, affected
  commands, distributed execution.
- **Cons:** heavier, more opinionated, more configuration; overlaps with
  dependency-cruiser for boundaries.
- **Why not chosen:** Turborepo is enough for task caching; boundaries are enforced by
  dependency-cruiser. Revisit if build orchestration needs grow.

### Polyrepo

- **Pros:** independent versioning and access control per repo.
- **Cons:** cross-cutting changes need coordinated releases; duplicated CI and tooling.
- **Why not chosen:** conflicts with a modular monolith developed by a small team.

### GitLab (SaaS or self-managed)

- **Pros:** integrated CI/CD and security scanning; self-managed option keeps code in our perimeter.
- **Cons:** different ecosystem; self-managed means operating it.
- **Why not chosen:** GitHub ecosystem (Actions, CodeQL, Renovate, Dependabot
  alerts) fits our tooling choices.

## Consequences

### Positive

- Atomic cross-package changes; one lockfile; one CI.
- Strict dependency resolution catches missing declarations early.
- Incremental builds/tests via Turborepo caching keep CI time manageable.

### Negative

- All code in one repo: access control is coarse (CODEOWNERS governs review, not read access).
- Turborepo cache correctness depends on accurate `inputs`/`outputs`; mistakes cause
  stale results — must be reviewed when packages are added.
- Corepack is bundled with Node.js 24, but the Node.js project has decided to stop
  bundling it in future major versions — **TO VERIFY** at the next Node LTS upgrade;
  we may need to install Corepack or pnpm explicitly.
- pnpm major upgrades can change lockfile format and defaults.

## How it is enforced

- `packageManager` field + Corepack pin the pnpm version; `engineStrict` and `.nvmrc`
  pin Node (ADR 0001).
- CI installs with a frozen lockfile; any lockfile drift fails.
- GitHub branch protection requires every CI gate (ADR 0020) and CODEOWNERS approvals.
- Turborepo task definitions are reviewed in PRs that add packages.

## Revisit triggers

- Corepack no longer available with our Node.js LTS → switch pnpm installation method.
- CI time grows beyond the agreed budget despite caching → consider remote cache or Nx.
- Need for per-team read access control → consider splitting repos.
