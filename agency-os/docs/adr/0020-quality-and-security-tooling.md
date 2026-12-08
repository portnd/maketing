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

## Amendment — 2026-12-01: exceptions to the release wait for security fixes

A critical advisory can land while its only fix is younger than the 3-day wait. That happened
with GHSA-ghv9-86vm-4v8m (`cross-spawn` < 7.1.0, command injection on Windows through batch
files): OSV-Scanner failed CI, and every fixed version had been published less than 3 days earlier.

- A security fix may skip the wait through `minimumReleaseAgeExclude`, **pinned to the exact
  version** (`name@x.y.z`), never a bare package name, so a later release of the same package still
  waits.
- Before adding an entry we diff the new version against the one it replaces. We look for new or
  changed runtime dependencies, install or lifecycle scripts, and new network, file system, `eval`
  or child-process use outside the fix. We also check that the lockfile integrity hash matches the
  tarball we reviewed. `trustPolicy: no-downgrade` still applies.
- Each entry carries the advisory, the publish date, the date it leaves the wait, and the review
  date. Remove it once the version is past the wait.
- First use: `cross-spawn@7.1.2`, forced through `overrides` for ESLint and Stryker's execa,
  both dev only. The change is limited to Windows batch-file escaping and keeps the same three
  runtime dependencies. 7.1.2 was chosen over 7.1.0 because it adds further hardening of the same
  code path. Its `prepare` script does not run for registry installs.
- Removed on 2026-12-02 after 04:05 UTC, once `cross-spawn@7.1.2` was past the wait. The
  `overrides` pin stays until ESLint and execa resolve to ≥ 7.1.0 without it.

## Amendment — 2026-12-04: dated exceptions to the container image scan

Trivy failed every pull request on two HIGH advisories in OpenSSL 3.5.9 (CVE-2026-107494,
CVE-2026-124709: denial of service through crafted QUIC frames), found in Debian 13's
`libssl3t64 3.5.9-1~deb13u1` inside the distroless runtime image. The fix (3.5.10-1~deb13u1) is in
Debian, but no distroless image carries it yet (latest `nodejs24-debian13:nonroot` digest checked
2026-12-04). Node itself does not load that library: its binary bundles its own OpenSSL, which is
also 3.5.9.

- Exceptions live in `agency-os/.trivyignore`, passed explicitly to every image scan in `ci.yml`
  and `deploy.yml`. Never `--skip`, a severity change or a removed scanner.
- Each entry names the advisory, why it does not apply, the fix we wait for, and carries an
  expiry (`exp:YYYY-MM-DD`, at most 14 days). After it the gate fails again and the entry is
  either renewed with a new check or removed.
- Accepted only when the vulnerable code path is unreachable in our deployment. Here: QUIC is
  unused (Node's QUIC is experimental and off; services speak HTTP/1.1 internally; public TLS ends
  at Caddy).
- First use: the two advisories above, expiring 2026-12-18. Remove them when a distroless digest
  with libssl 3.5.10 and a Node 24 release bundling OpenSSL ≥ 3.5.10 are available (bump
  `RUNTIME_IMAGE` and `BUILD_IMAGE` in the Dockerfile).
- Removed on 2026-12-09. The `nodejs24-debian13:nonroot` digest `sha256:205ca5a5…` ships
  `libssl3t64 3.5.10-1~deb13u1`, and Trivy reports 0 HIGH/CRITICAL findings for the base image
  and for all four Agency OS images with no exceptions. Node 24.23.0 still bundles OpenSSL 3.5.9,
  which Trivy does not report. The same QUIC code path is unreachable there for the reason
  above. Renovate picks up the Node release that bundles OpenSSL ≥ 3.5.10 through the same
  digest group.
