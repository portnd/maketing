# 0022. No n8n (or other low-code automation platforms) in the production system

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Founder, Claude
- **Related:** ACTION_PLAN §2.2 A22; ENGINEERING_STANDARDS §1, §5, §6, §8; ADR [0006](0006-temporal-cloud-for-durable-workflows.md), [0020](0020-quality-and-security-tooling.md)

## Context

Low-code automation tools (n8n, Zapier, Make) are common in marketing agencies and
fast for prototyping integrations. In Agency OS, automations send messages to
clients' customers, spend ad budgets, handle personal data and OAuth tokens, and
must respect autonomy levels, kill switches, audit logging and tenant isolation.
They must also be tested, reviewed and versioned like any other code.

## Decision

1. **No n8n, Zapier, Make or similar platform in any production or staging data
   path**, and none may hold client credentials, OAuth tokens or personal data.
2. All automation is implemented as **Temporal workflows/activities in TypeScript**
   (ADR 0006), with tests, evals where LLMs are involved, approval gates and audit.
3. Prototyping with such tools is allowed only with **synthetic data and agency-owned
   test accounts**; nothing built there is promoted — it is re-implemented in code.

## Alternatives considered

### n8n self-hosted for integrations and ops automations

- **Pros:** very fast to build and change flows; large node library; visual
  debugging; self-hostable inside AWS; non-engineers can contribute.
- **Cons:** flows are not reviewed/tested like code (JSON exports diff poorly, no
  unit tests, no type checking); credentials stored in n8n's own store outside our
  KMS envelope design; bypasses RLS, audit hash chain, approval gates and cost
  ledger unless rebuilt inside it; another internet-facing app to patch; n8n's
  "Sustainable Use License" (fair-code) restricts some commercial uses and needs legal review.
- **Why not chosen:** fails security, testability and auditability requirements.

### Zapier / Make (SaaS)

- **Pros:** zero infrastructure; huge connector catalogue.
- **Cons:** client data and tokens leave our perimeter; per-task pricing; same
  testing/audit gaps.
- **Why not chosen:** perimeter and governance.

### n8n for internal, non-client operations only

- **Pros:** quick wins for agency back-office tasks.
- **Cons:** a second automation platform to secure; scope creep toward client data is likely.
- **Why not chosen:** keep one automation platform; revisit only with an explicit boundary.

## Consequences

### Positive

- One automation platform with uniform testing, security, audit and cost tracking.
- No shadow automations holding client credentials.

### Negative

- Every integration requires engineering time; non-engineers cannot build
  automations themselves.
- Some quick experiments will be slower than in a visual tool.

## How it is enforced

- No n8n/Zapier/Make credentials are created in Secrets Manager or the IdP; client
  OAuth apps are registered only for Agency OS redirect URIs.
- Terraform/Checkov and review: no such service in `infra/`; SCP/network controls
  give no path from production data stores to such tools.
- Review and CODEOWNERS on `platform/connectors`; quarterly access review checks for
  connected third-party apps on client platform accounts.

## Revisit triggers

- A clear, recurring need for non-engineer-built automations on non-sensitive data
  emerges (e.g. internal reporting) → write an ADR defining a sandboxed boundary.
- A low-code tool provides code-reviewable, testable, version-controlled flows with
  integration into our KMS, audit and approval model.
