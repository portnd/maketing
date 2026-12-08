# 0051. Brand-owned customer apps live outside Agency OS; Agency OS reads only a lead summary

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Founder (sole decision-maker; decided 2026-12-09), Claude
- **Related:** ACTION_PLAN §8.16; ADR [0002](0002-modular-monolith-hexagonal-bounded-contexts.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md) (data connections and the
  warehouse), [0032](0032-booking-engine.md), [0033](0033-web-engine-design-directions-site-workspaces-and-hosting-targets.md)
  (a repository per client site), [0049](0049-business-model-playbooks.md). The JE Solar app's own
  design: ADR 0001 in its repository, `je-solar-intake`.

## Context

JE Solar (client #2, playbook `quote_project`) wants a button in its LINE OA rich menu that opens an
app. The customer pins their house on a map, gives their electricity use (from PEA's bill history,
with consent), answers a few questions, picks survey dates and sees a preliminary estimate. The
engineer gets the site information before the first call.

The first design (PR #55) made this a module in Agency OS, `modules/solar-intake`, with its data in
JE's workspace under RLS. On 2026-12-09 the founder asked whether a brand's own app belongs in the
agency platform at all, and decided it does not:

- **The data is the brand's.** The customers, their homes, their PEA account numbers and JE's
  pricing figures all belong to JE. JE is the controller, and the agency is a processor.
- **Leaving must be easy.** If JE stops working with the agency, JE must keep a working app and all
  its data, without anyone extracting a module and a schema from the agency's platform and database.
- **The logic is one brand's.** The estimator, PEA tariffs and survey flow serve one solar installer.
  Agency OS's engines serve every client.

ADR 0033 already keeps each client's website in its own repository so the client can leave with it.
This ADR applies the same rule to customer-facing apps.

## Decision

### 1. The rule

An app is built **outside** Agency OS, in its own repository with its own database and deployment,
when all three hold:

1. its users are the brand's own customers;
2. it stores those customers' personal data, or the brand's commercial figures, as its main purpose;
3. its logic is specific to that brand or its trade rather than shared by the agency's engines.

Everything else stays inside Agency OS: research, content, media, reporting, approvals, the client
portal, and the engines every client uses.

### 2. The first case: the JE Solar site-survey app

The app lives in the repository `je-solar-intake`, with its own ADR 0001.

- **Stack and gates.** The same stack and quality gates as Agency OS: TypeScript on Node 24,
  Fastify, Kysely and PostgreSQL, Next.js, Vitest with coverage and mutation testing,
  dependency-cruiser, gitleaks, OSV, Semgrep and CodeQL.
- **No shared runtime.** It has no runtime dependency on Agency OS packages. The small kernel
  (Result, errors, ids) is copied, not shared.
- **Ownership.** The agency builds and runs it. Who holds the repository and hosting account is
  settled with JE before the first deploy.

The domain written in PR #55 (estimator, tariff, intake validation, lifecycle, reference codes,
consent) moved there unchanged with its tests. PR #55 no longer adds `modules/solar-intake`, and
its migration was never committed.

### 3. What Agency OS receives: a lead summary through a data connection

The agency must still measure what its marketing brings the client. A brand app exposes a read-only
export, authenticated by a token the brand can revoke. Each row has:

- a reference;
- a date;
- the coarse area (district and province);
- the status;
- a size or value band;
- the source or UTM.

It never includes a LINE id, a location, account numbers, answers or notes. Agency OS stores that
token as a data connection in the vault (ADR 0028), and a worker syncs the rows into the warehouse.
Reports and agents read them there, as they read any other source. The connector ships in its own
PR, with a data-catalog entry.

### 4. Booking stays where it is

The Booking Engine (ADR 0032) is inside Agency OS and meets conditions 1 and 2. It stays, because
its logic is shared by every service client (catalogue, providers, availability, reminders) and it
was decided before this rule. **Revisit trigger:** a client asks to take its bookings with it, or a
second client needs booking logic the engine cannot express. That would mean moving booking to a
per-client app under this ADR.

## Alternatives considered

### Keep the app as a module in Agency OS (PR #55 as first written)

- **Pros:** it reuses Agency OS's auth, audit, outbox, RLS, Console and MCP, so there is one system
  to run.
- **Cons:** the brand's customers and pricing live on the agency's platform, and handing them over
  means extracting code and data. Trade-specific logic accumulates in a platform meant for every
  client.
- **Why not chosen:** the founder's decision on 2026-12-09 (Context).

### The same monorepo, deployed separately

- **Pros:** shared packages and one CI configuration.
- **Cons:** the brand cannot take its app without the agency's whole repository. A shared package
  change can break a client's app.
- **Why not chosen:** it does not make leaving easy.

## Consequences

### Positive

- A client can leave with its app and data, as with its website (ADR 0033).
- Agency OS keeps a clean scope: the agency's work and every client's shared engines.
- Agency OS never holds the brand's customers' identities or account numbers, so a leak there
  exposes less.

### Negative

- Each brand app is another system to run: CI, dependency updates, a database, backups and
  deploys.
- Fixes to copied kernel code are applied in each repository.
- Staff use a second sign-in for the brand app's staff pages until single sign-on is worth adding.

### Follow-ups

| Item                                                                   | Owner        | When                       |
| ---------------------------------------------------------------------- | ------------ | -------------------------- |
| Lead-summary connector (vault data connection, worker sync, warehouse) | Claude       | after the JE app's export  |
| Who holds the JE app's repository and hosting account                  | Founder + JE | before the JE app's deploy |
