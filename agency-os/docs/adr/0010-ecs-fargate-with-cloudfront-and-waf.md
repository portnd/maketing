# 0010. ECS on Fargate for all services, fronted by CloudFront + AWS WAF

- **Status:** Superseded for stage 1 by [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md); kept as the AWS exit path
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A10; ENGINEERING_STANDARDS §5, §7, §8.2, §9; ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md), [0006](0006-temporal-cloud-for-durable-workflows.md), [0017](0017-nextjs-react-tailwind-shadcn-frontend.md)

## Context

Deployables: `apps/api` (HTTP + webhooks), `apps/worker` (long-running Temporal
pollers), `apps/console` and `apps/portal` (Next.js). Later: Langfuse (self-hosted,
ADR 0018) and `services/ml` (Python). We want no server or cluster administration,
horizontal scaling, rolling/blue-green deploys with automatic rollback, and an edge
layer with WAF and DDoS protection.

## Decision

1. **Amazon ECS on AWS Fargate** runs every container: api, worker, console, portal,
   and later Langfuse and ML.
2. **Edge:** **CloudFront** in front of public endpoints, with **AWS WAF** (managed
   rule groups + our rate rules) attached; origins are internal/private ALBs where
   possible, never directly exposed.
3. **Networking:** private subnets for tasks; egress through NAT or VPC endpoints for
   AWS services; security groups least-privilege.
4. **Images:** built once in CI, scanned by Trivy, pushed to ECR, promoted by digest
   from staging to prod. Non-root, minimal base images.
5. **Deploys:** ECS rolling or blue/green with health checks and automatic rollback
   (ENGINEERING_STANDARDS §8.2). Migrations run as a one-off ECS task before app deploy.
6. Workers scale on Temporal task-queue backlog metrics; API scales on CPU/latency.

## Alternatives considered

### Amazon EKS (Kubernetes)

- **Pros:** industry standard; huge ecosystem (operators, Helm); portable across clouds;
  fine-grained scheduling.
- **Cons:** cluster upgrades, add-ons, networking and security hardening are an
  ongoing job; more attack surface; higher baseline cost.
- **Why not chosen:** we have a handful of services; Kubernetes' power is not needed
  and its operations cost is real.

### AWS Lambda (+ API Gateway)

- **Pros:** zero idle cost; automatic scaling; no containers to manage.
- **Cons:** poor fit for long-lived Temporal worker pollers; cold starts; DB
  connection management harder; execution time limits; Next.js on Lambda needs
  adapters.
- **Why not chosen:** workers must be long-running processes.

### AWS App Runner

- **Pros:** simplest container hosting; managed HTTPS and scaling.
- **Cons:** less control over networking, deployment strategy and worker-style
  (non-HTTP) services; narrower feature set.
- **Why not chosen:** does not fit non-HTTP workers and our rollout requirements.

### EC2 (ASG) with self-managed containers

- **Pros:** cheapest at steady high utilisation; full control.
- **Cons:** patching, AMIs, capacity management are ours.
- **Why not chosen:** operations burden.

## Consequences

### Positive

- No servers or cluster control plane to patch; per-task isolation.
- Same deployment model for every service; scales horizontally.
- WAF + CloudFront protect against common attacks and volumetric abuse at the edge.

### Negative

- Fargate costs more per vCPU-hour than EC2 at high steady utilisation.
- Less flexibility than Kubernetes (sidecars and scheduling options are narrower).
- CloudFront is a global edge: responses containing personal data must not be cached
  at edge locations (cache policies must disable caching for authenticated/API paths).
- **TO VERIFY (W0, ADR 0008):** ECS Fargate and AWS WAF availability in `ap-southeast-7`.

## How it is enforced

- Terraform modules (ADR 0011) are the only way to create services; Checkov gate checks
  public exposure, encryption, logging and least privilege.
- CI `build` → `Trivy` gate on every image; deploy pipeline promotes by image digest.
- CloudFront cache policies for `/v1/*` and authenticated routes are defined in
  Terraform and reviewed (CODEOWNERS on `infra/`).
- Health checks and SLO-based alarms drive automatic rollback.

## Revisit triggers

- Number of services or scheduling needs grows such that Kubernetes features are
  required (e.g. many sidecars, GPU scheduling for media/ML).
- Fargate spend becomes a material share of infra cost with steady utilisation →
  evaluate ECS on EC2 capacity providers.
- A required Fargate feature is missing in the chosen region.

## Amendment — 2026-12-01 (Sprint 2): container image

One image (`agency-os/Dockerfile`) runs both the API (default command) and the
migrator (`node_modules/@agency-os/db/dist/cli/migrate-main.js`), so a release always
ships schema and code built from the same commit.

- Build stage `node:24-trixie-slim`, runtime `gcr.io/distroless/nodejs24-debian13:nonroot`,
  both pinned by digest (Renovate bumps them). The runtime has no shell or package
  manager and runs as UID 65532.
- **Debian 13, not 12:** on 2026-12-01 the Debian 12 distroless image still carried an
  unpatched `libssl3` (1 CRITICAL, 6 HIGH with fixes available, per Trivy). The
  Debian 13 image had none.
- **Enforced by:** CI `image` job — hadolint, build, Trivy image scan failing on
  fixable HIGH/CRITICAL vulnerabilities or embedded secrets.
