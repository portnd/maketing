# 0008. AWS as the single cloud; Thailand region preferred, Singapore as fallback

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A8, §6 W0; ENGINEERING_STANDARDS §4.5, §5, §9; ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md), [0009](0009-aws-organizations-control-tower-account-structure.md), [0010](0010-ecs-fargate-with-cloudfront-and-waf.md), [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md)

## Context

All client data (personal data under Thailand's PDPA, home addresses, OAuth tokens)
should sit inside one security boundary, close to users in Thailand. We want a
single cloud so IAM, KMS, logging, network controls and audit are uniform, and the
landing zone is SOC 2 / ISO 27001-ready.

AWS operates an Asia Pacific (Thailand) region, `ap-southeast-7`. Newer regions
often launch without every managed service or feature, so availability of each
service we depend on must be checked before committing.

## Decision

1. **Cloud:** AWS only for infrastructure that stores or processes client data.
   (SaaS exceptions — Temporal Cloud, IdP, Anthropic API, observability vendor —
   are covered by their own ADRs and DPAs.)
2. **Primary region:** **`ap-southeast-7` (Asia Pacific – Thailand)** if every
   required service below is available there with the features we need.
   **Fallback:** **`ap-southeast-1` (Singapore)** for the whole stack.
3. **One region for the data plane.** We do not split DB and compute across
   regions; if the Thailand region lacks a hard dependency, the whole stack goes to
   Singapore. A narrow exception is allowed for stateless, fallback-only calls
   (e.g. Bedrock fallback, ADR 0015) if documented.
4. The decision is made and recorded (by updating this ADR's status line) at the
   end of **W0**, before any production data exists, because moving regions later
   requires a data migration.

### Availability checklist — all **TO VERIFY in W0** (owner: Claude, sign-off: Founder)

| Service / feature                                                                          | ap-southeast-7 | ap-southeast-1 |
| ------------------------------------------------------------------------------------------ | -------------- | -------------- |
| Aurora PostgreSQL 17-compatible, Multi-AZ, PITR                                            | TO VERIFY      | TO VERIFY      |
| pgvector extension on Aurora PG 17 (version, HNSW)                                         | TO VERIFY      | TO VERIFY      |
| ElastiCache for Valkey (node-based and serverless)                                         | TO VERIFY      | TO VERIFY      |
| ECS on Fargate                                                                             | TO VERIFY      | TO VERIFY      |
| AWS WAF (regional and for CloudFront)                                                      | TO VERIFY      | TO VERIFY      |
| Amazon Bedrock with the Claude models we route to (ADR 0015)                               | TO VERIFY      | TO VERIFY      |
| RDS Proxy                                                                                  | TO VERIFY      | TO VERIFY      |
| Control Tower governance, IAM Identity Center, GuardDuty, Security Hub, Config, CloudTrail | TO VERIFY      | TO VERIFY      |
| KMS (multi-Region keys if needed), Secrets Manager rotation                                | TO VERIFY      | TO VERIFY      |
| Region opt-in requirement and any account-level enablement steps                           | TO VERIFY      | n/a            |

## Alternatives considered

### Singapore (`ap-southeast-1`) as primary from the start

- **Pros:** mature region with broad service and feature availability; large
  ecosystem of vendors with presence there.
- **Cons:** data stored outside Thailand; marginally higher latency to Thai users
  (not measured by us).
- **Why not chosen as primary:** data located in Thailand is a stronger position for
  PDPA conversations with clients, if available. Kept as the fallback.

### Multi-cloud or GCP/Azure

- **Pros:** GCP and Azure also have regional presence and strong managed services;
  avoids single-vendor dependence.
- **Cons:** multiple security perimeters, IAM models and audit trails; more
  expertise needed; no clear functional gain for our workload.
- **Why not chosen:** one security boundary is a core goal (ACTION_PLAN v1.1).

### Split regions (DB in Thailand, missing services in Singapore)

- **Pros:** keeps primary data in Thailand while using services that are only in Singapore.
- **Cons:** cross-region latency on hot paths; cross-region data transfer cost;
  more complex networking, DR and audit; personal data still crosses borders.
- **Why not chosen:** complexity without solving the data-location concern.

## Consequences

### Positive

- One IAM/KMS/logging perimeter; consistent security tooling.
- If Thailand qualifies: data residency in-country, a simple story for clients.

### Negative

- A newer region may receive new services/features later than older regions;
  we may be blocked on features that exist elsewhere.
- If we fall back to Singapore, personal data is transferred abroad: PDPA
  cross-border transfer requirements apply and must be covered in client contracts
  and DPAs (legal review, ACTION_PLAN C10).
- Pricing in newer regions may differ from Singapore (not checked).
- Several SaaS dependencies (Anthropic API, IdP, Temporal Cloud, observability)
  process data outside Thailand regardless; this ADR does not remove that.

## How it is enforced

- Terraform (ADR 0011): region is a single variable per environment; provider
  configuration and Service Control Policies deny resource creation outside the
  approved region(s), except global services.
- Checkov and AWS Config rules flag resources in unapproved regions.
- W0 checklist above must be fully resolved before the first production apply.

## Revisit triggers

- W0 check finds any hard dependency missing in `ap-southeast-7` → switch to
  `ap-southeast-1` and update this ADR.
- A missing service later becomes available in `ap-southeast-7` while we run in
  Singapore → evaluate migration cost vs. client/legal value (gets harder as data grows).
- Thai regulation or a client contract mandates in-country storage.
