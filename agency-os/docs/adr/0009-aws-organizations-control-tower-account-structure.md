# 0009. AWS Organizations + Control Tower multi-account structure with IAM Identity Center

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A9, §5 C1, §6 W0; ENGINEERING_STANDARDS §5; ADR [0008](0008-aws-region-thailand-with-singapore-fallback.md), [0011](0011-terraform-infrastructure-as-code.md)

## Context

A single AWS account mixes dev experiments with production client data, makes
least-privilege hard, and lets a compromised credential reach everything. Auditors
(SOC 2 Type I target at month 12, ISO 27001 later) expect environment separation,
central immutable logging, and MFA-protected human access.

## Decision

1. **AWS Organizations** with **AWS Control Tower** as the landing zone.
2. Accounts (minimum set):
   - `management` — billing and Organizations only; no workloads;
   - `security` — security tooling delegated admin (GuardDuty, Security Hub, Config aggregator);
   - `log-archive` — organization CloudTrail and Config logs in S3 with Object Lock /
     restrictive bucket policy; nobody can delete or alter logs;
   - `dev`, `staging`, `prod` — workload accounts, one per environment.
     Additional accounts (e.g. `shared-services`, sandboxes) only via ADR amendment.
3. **IAM Identity Center** for all human access, **MFA enforced**, permission sets
   per role; no IAM users with long-lived keys. CI uses OIDC federation
   (GitHub → IAM roles), no stored AWS keys.
4. **Service Control Policies**: deny leaving the organization, disabling
   CloudTrail/GuardDuty/Config, unapproved regions (ADR 0008), and root user actions
   in member accounts.
5. Organization-wide **CloudTrail**, **GuardDuty**, **Security Hub**, **AWS Config**
   enabled in W0.
6. Control Tower is bootstrapped once (console/API as AWS requires); everything
   that Terraform can manage afterwards is managed by Terraform (ADR 0011).

## Alternatives considered

### Single AWS account with tagging/IAM separation

- **Pros:** simplest; no cross-account networking or role assumption; cheapest to start.
- **Cons:** blast radius is the whole company; IAM policies become complex and
  error-prone; auditors expect account separation.
- **Why not chosen:** fails security-first and audit readiness.

### AWS Organizations without Control Tower (hand-built landing zone)

- **Pros:** full control; no Control Tower opinions or drift-repair constraints;
  everything in Terraform from day one.
- **Cons:** we must build and maintain guardrails, log archive and account vending
  ourselves.
- **Why not chosen:** Control Tower provides audited defaults quickly; acceptable
  constraints for our size.

### Terraform-based landing zone frameworks (e.g. Account Factory for Terraform)

- **Pros:** account vending as code integrated with Control Tower.
- **Cons:** extra moving parts (pipelines, repos) for an organization that will
  have few accounts.
- **Why not chosen now:** account count is small; revisit if we vend many accounts.

## Consequences

### Positive

- Production is isolated from dev mistakes and compromised dev credentials.
- Immutable central audit trail; SOC 2 / ISO 27001 evidence available early.
- Human access is MFA-protected and short-lived.

### Negative

- Cross-account plumbing (role assumption, networking, KMS key policies, ECR sharing)
  adds setup work.
- Control Tower has its own lifecycle (landing zone versions, drift) to manage, and
  parts of its setup are outside Terraform.
- Some cost for organization-wide security services in every account.
- **TO VERIFY (W0):** Control Tower support for governing `ap-southeast-7` (and
  whether it can be the home region), plus availability of GuardDuty, Security Hub
  and Config there.

## How it is enforced

- SCPs block disabling security services and unapproved regions at the organization level.
- Terraform in `infra/terraform/landing-zone/`, reviewed via PR; Checkov gate in CI.
- Security Hub standards and Config rules report drift; findings reviewed monthly
  (ACTION_PLAN §10 cadence).
- GitHub Actions authenticate to AWS only via OIDC roles (no secrets), enforced by
  gitleaks and review.

## Revisit triggers

- We need to vend more than a handful of accounts (e.g. per-client dedicated
  environments) → adopt account vending as code.
- Control Tower cannot govern the chosen region.
- Audit (SOC 2 / ISO 27001) findings require structural changes.
