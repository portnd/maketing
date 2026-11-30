# NNNN. Title in imperative or noun form

- **Status:** Proposed | Accepted | Deprecated | Superseded by [NNNN](NNNN-slug.md)
- **Date:** YYYY-MM-DD
- **Deciders:** names / roles
- **Related:** links to other ADRs, ENGINEERING_STANDARDS sections, issues

<!--
MADR-style template adapted for Agency OS.
Rules:
- One decision per ADR. File name: NNNN-kebab-case-title.md (4-digit, never reused).
- Accepted ADRs are immutable except for typo fixes and status changes.
  To change a decision, write a new ADR that supersedes the old one and
  update the old one's Status line to "Superseded by NNNN".
- Any deviation from ENGINEERING_STANDARDS.md needs an ADR approved before merge.
- Mark every claim that has not been verified as **TO VERIFY** with the owner
  and the week it will be checked. Do not state unverified versions,
  availability or benchmark numbers as fact.
- Keep it short. Link out for detail.
-->

## Context

What forces are at play: business need, constraints (security, PDPA, budget,
team), technical facts, and what happens if we do nothing. State facts with
their source/date when they could change.

## Decision

The decision, stated so that someone can check whether the code complies.
Include pinned versions only when they are part of the decision.

## Alternatives considered

### Option A — name

- **Pros:** real advantages, stated fairly.
- **Cons:** real costs.
- **Why not chosen:** the deciding factor.

### Option B — name

- **Pros:**
- **Cons:**
- **Why not chosen:**

## Consequences

### Positive

- …

### Negative

- … (costs, risks, lock-in, new work we take on)

## How it is enforced

Which CI gate, tool, configuration file, CODEOWNERS rule, test suite or review
convention makes this decision stick (see ENGINEERING_STANDARDS §8.1). If it is
enforced only by review, say so explicitly.

## Revisit triggers

Concrete, observable conditions that reopen this decision, for example:

- a pinned dependency publishes a version we cannot adopt because of this decision;
- a measured metric crosses a threshold (state the metric and threshold);
- a vendor changes licence, pricing, region availability or support status.
