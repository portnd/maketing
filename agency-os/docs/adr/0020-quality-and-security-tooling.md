# 0020. Quality and security tooling enforced in CI

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A20; ENGINEERING_STANDARDS §2, §3, §4.1, §5, §8.1; ADR [0001](0001-typescript-on-nodejs-24-lts.md), [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0005](0005-sql-first-migrations-and-kysely.md), [0011](0011-terraform-infrastructure-as-code.md), [0021](0021-pnpm-turborepo-monorepo-on-github.md)

## Context

Standards that depend on memory erode. Every rule in ENGINEERING_STANDARDS that a
machine can check should be checked on every PR, so reviewers spend time on design
and domain correctness, not style or known vulnerability patterns.

## Decision

The following tools are mandatory, configured at the repo root and run in CI in
the order of ENGINEERING_STANDARDS §8.1:

| Concern            | Tool                                                                                           | Gate                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Formatting         | **Prettier**                                                                                   | `format` (`prettier --check`)                                                                        |
| Lint               | **ESLint + typescript-eslint** `strict-type-checked` + `stylistic-type-checked`, zero warnings | `lint` (`--max-warnings=0`)                                                                          |
| Types              | `tsc` (TypeScript 6.0.x, ADR 0001)                                                             | `typecheck`                                                                                          |
| Architecture       | **dependency-cruiser**                                                                         | `dependency-cruiser`                                                                                 |
| Migrations         | **Squawk**                                                                                     | `squawk`                                                                                             |
| Secrets            | **gitleaks**                                                                                   | `gitleaks` (also pre-commit)                                                                         |
| SAST               | **Semgrep** + **CodeQL**                                                                       | `Semgrep` + `CodeQL`                                                                                 |
| Dependencies (SCA) | **osv-scanner**                                                                                | `osv-scanner`                                                                                        |
| IaC                | **Checkov**                                                                                    | `Checkov`                                                                                            |
| Containers         | **Trivy**                                                                                      | `Trivy`                                                                                              |
| Updates            | **Renovate**                                                                                   | PRs; grouped; no auto-merge for TypeScript/typescript-eslint, runtime or security-sensitive packages |

Supporting supply-chain settings: exact versions (`saveExact`), committed lockfile,
`minimumReleaseAge` of 3 days in pnpm (new releases are not installed until they
have been public for 3 days), GitHub Actions pinned by commit SHA, SBOM per release.

Custom Semgrep rules encode project-specific bans (e.g. `process.env` outside
`platform/config`, `new Date()` in domain/application, raw SQL string concatenation,
LLM SDK imports outside `platform/agent-runtime`).

## Alternatives considered

### Biome (formatter + linter) instead of ESLint + Prettier

- **Pros:** single fast tool; simpler config.
- **Cons:** type-aware lint rules comparable to `strict-type-checked` are not
  equivalent (coverage of typed rules differs — to re-check when revisiting).
- **Why not chosen:** type-aware rules are a core requirement.

### Snyk / commercial SCA instead of osv-scanner

- **Pros:** curated vulnerability DB, reachability analysis, fix PRs, dashboards.
- **Cons:** cost; another vendor with repo access.
- **Why not chosen now:** osv-scanner + Renovate + CodeQL cover the baseline; revisit
  for SOC 2 if auditors ask for more.

### Only CodeQL (no Semgrep)

- **Pros:** one SAST tool; deep dataflow analysis.
- **Cons:** writing quick project-specific rules is harder than in Semgrep.
- **Why not chosen:** Semgrep is our vehicle for custom project rules; CodeQL for deep analysis.

### Dependabot instead of Renovate

- **Pros:** built into GitHub; zero setup.
- **Cons:** less flexible grouping, scheduling and monorepo rules.
- **Why not chosen:** we need grouping (e.g. TypeScript with typescript-eslint) and
  holds (TypeScript < 6.1).

## Consequences

### Positive

- Rules are enforced uniformly and early; review focuses on substance.
- Known vulnerability classes and secrets are caught before merge.

### Negative

- CI time and maintenance of many tools; false positives require triage and
  documented suppressions.
- Strict lint slows initial development until patterns settle.
- Tool version upgrades (especially typescript-eslint) can be blocking (ADR 0001).
- `minimumReleaseAge` delays urgent security patches by up to 3 days unless explicitly
  overridden for that package.

## How it is enforced

- GitHub branch protection on `main` requires all CI checks above to pass
  (ADR 0021); no bypass for admins except documented break-glass.
- Suppressions (`eslint-disable`, `nosemgrep`, Checkov skips) require a reason
  comment; Semgrep rule flags suppressions without one.
- `pnpm verify` runs the local subset (format, lint, depcruise, squawk, typecheck,
  coverage, build) before pushing.

## Revisit triggers

- A tool is unmaintained or no longer supports our Node/TypeScript versions.
- CI wall time exceeds the agreed budget due to tooling → consolidate tools.
- SOC 2 / ISO 27001 audit requires capabilities we lack (e.g. reachability-based SCA).
- typescript-eslint supports TypeScript 7 → coordinate upgrade with ADR 0001.

## Amendment — 2026-12-01: pnpm trust policy and Semgrep supply-chain rules

- Added `trustPolicy: no-downgrade` (reject a version published with weaker trust evidence than
  an earlier version of the same package) and `blockExoticSubdeps: true` (transitive dependencies
  only from the registry, never from git or tarball URLs). The current lockfile installs cleanly
  under both.
- Semgrep's generic `pnpm-minimum-release-age` rule asks for 7 days. We keep **3 days**, the
  trade-off above: 7 days would also hold back urgent security patches for a week (and would
  re-resolve ~30 current packages). The rule is suppressed on that one line with this ADR as the
  reason; any other pnpm policy finding still fails CI.
- Community-rule false positives in tests (fixture IDs, fake secrets whose redaction is under
  test) are suppressed line by line with `nosemgrep: <rule-id> -- <reason>`, never by excluding a
  rule or path globally.
