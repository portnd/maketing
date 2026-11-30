# 0011. Terraform for infrastructure as code (kept OpenTofu-compatible)

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A11, §12 step 8; ENGINEERING_STANDARDS §5, §8; ADR [0009](0009-aws-organizations-control-tower-account-structure.md), [0010](0010-ecs-fargate-with-cloudfront-and-waf.md)

## Context

Every piece of infrastructure (landing zone, networking, data stores, compute,
observability, IAM) must be reviewable, reproducible across `dev`/`staging`/`prod`,
and scanned for misconfiguration before it is applied.

## Decision

1. **Terraform (HCL)** in `infra/terraform/`, organised by layer
   (landing-zone, networking, data, compute, observability) and environment.
2. **Stay OpenTofu-compatible:** avoid features that exist only in one of the two
   tools unless an ADR amendment accepts the lock-in. This keeps a licence/vendor
   exit path.
3. **Remote state** in S3 (encrypted with KMS, versioned, access-restricted) with
   state locking; one state per layer per environment.
4. **Pipeline:** `fmt -check` → `validate` → Checkov → `plan` on every PR (plan output
   attached to the PR); `apply` only from the main branch through a protected
   environment with approval, using OIDC-assumed roles.
5. Until the AWS Organization exists (C1), code is written and validated locally
   with `plan` only (ACTION_PLAN §12 step 8).
6. Provider and module versions are pinned; Renovate proposes upgrades.

## Alternatives considered

### AWS CDK (TypeScript)

- **Pros:** same language as the application; high-level constructs; strong AWS coverage.
- **Cons:** synthesises to CloudFormation (stack limits, slower deploys, drift
  handling); imperative code makes infra review harder; AWS-only.
- **Why not chosen:** declarative HCL plans are easier to review and scan; the
  Terraform ecosystem covers non-AWS providers (GitHub, IdP, observability vendors).

### Pulumi (TypeScript)

- **Pros:** real programming language; multi-cloud; good testing story.
- **Cons:** smaller ecosystem and talent pool than Terraform; state backend and
  service considerations; general-purpose code invites complexity in infra.
- **Why not chosen:** ecosystem size and reviewability.

### CloudFormation directly

- **Pros:** native to AWS; no state file to manage.
- **Cons:** verbose; weaker modularity; AWS-only.
- **Why not chosen:** same reasons as CDK, with worse ergonomics.

### OpenTofu as the primary tool

- **Pros:** open-source licence (MPL) under the Linux Foundation; drop-in for most
  Terraform code; some features Terraform lacks.
- **Cons:** ecosystem docs and vendor support are Terraform-first; divergence grows over time.
- **Why not chosen now:** we stay compatible and can switch; see revisit triggers.

## Consequences

### Positive

- Infra changes are reviewed, planned and scanned before apply; environments are reproducible.
- One tool for AWS plus GitHub, IdP and observability configuration.

### Negative

- Terraform is under HashiCorp's Business Source License since 2023; acceptable for
  internal use, but it is a vendor-dependence risk (hence OpenTofu compatibility).
- State files are sensitive (may contain secrets/ARNs) and need strict access control.
- Control Tower bootstrap and a few AWS features are outside Terraform's control
  (ADR 0009), creating a small manual surface to document.

## How it is enforced

- CI: `terraform fmt -check`, `validate`, **Checkov** gate, `plan` on PRs touching `infra/`.
- CODEOWNERS: `infra/` requires review; production apply requires an approval in a
  protected GitHub environment.
- SCPs and IAM: humans have no write permissions in `prod` outside break-glass
  roles; changes go through the pipeline.
- AWS Config detects drift from manual changes.

## Revisit triggers

- Terraform licence or pricing changes affect our use → migrate to OpenTofu.
- A feature we need exists only in OpenTofu (or only in Terraform) → decide via ADR.
- Plan/apply times or state size become a bottleneck → re-split state.
