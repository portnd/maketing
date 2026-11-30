# CLAUDE.md — Agency OS

This folder holds the plan and (from Sprint 1) the code for **Agency OS**, the core system of an AI-native marketing agency in Thailand. It is a real, enterprise-grade business system — not a demo.

## Read before any work
- `ACTION_PLAN.md` — current phase, decisions (D-series), tech stack (A-series), engine specs and Sprint plan. Keep it updated when decisions or status change.
- `ENGINEERING_STANDARDS.md` — mandatory for every line of code, schema, infra and prompt. Deviations require an ADR in `docs/adr/`.

## Non-negotiables (summary — the standards file is authoritative)
- Every function ships with tests in the same change; run them and report real results.
- Security and performance are considered on every change: tenant isolation (FORCE RLS), deny-by-default authz, input validation, secrets in KMS/Secrets Manager, prompt-injection defences for agents, indexes / no N+1 / slow work moved to Temporal.
- Clean architecture: modular monolith, hexagonal layers, dependency rule enforced by dependency-cruiser.
- Database: SQL-first forward-only migrations (Squawk-linted), UUIDv7, `timestamptz`, constraints by default, `tenant_id` on every tenant table.
- Quality gates fail → the date slips, never the quality.

## Conventions
- Talk to the user in Thai. Code, identifiers, commits and ADRs in English.
- Conventional Commits.
