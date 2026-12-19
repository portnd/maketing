# 0062. An order starts Claude at once, on the computer that has it

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** amends ADR [0058](0058-a-production-queue-claude-works.md) §2; ADR
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md), [0059](0059-an-order-carries-the-whole-craft.md)

## Context

ADR 0058 had a scheduled check on the agency's computer look at the queue every half hour. The
founder wants the order button to start the work at once: "check whether Claude is open on this
machine; if not, tell me to open it; if it is, send the work to it". They agreed to the design below
on 19 Dec 2026 and ordered it in this session. ADR 0030 still holds: no model key on the server,
no added cost; Claude Code runs on the founder's own subscription on that computer.

## Decision

1. **A helper on that computer** (`apps/production-helper`), started at login by launchd and
   restarted when it stops. It only makes outbound calls. It long-polls
   `POST /v1/public/production-helper/wait`: the server answers at once when an order waits and
   otherwise holds the call about 25 s, so an order starts within a second or two and waiting costs
   two small requests a minute and no tokens.
2. **Its own narrow credential.** A workspace owner issues a helper token in the console; it is
   shown once, kept on the computer in the login Keychain, and the server keeps only its SHA-256.
   The token can do one thing: wait for orders of its workspace (and so say the helper is there).
   It cannot read or change content; it can be revoked at any time.
3. **Presence.** Every call records when the helper last asked, the free disk and how many orders it
   runs. Not heard from in 45 s means offline. The console then says either that the work was sent
   to Claude, its place in the queue and how many orders Claude is on, or that the computer with
   Claude is not on and the order starts by itself when it is. The order waits in the queue either
   way, as before.
4. **Claude does the order, not the helper.** For each waiting order the helper starts Claude Code
   headless (`claude -p`) in a fresh folder. Claude takes the order with `take_production_job` over
   the agency-os MCP server under the founder's own login, exactly as a person-started worker does
   (lease, reports, hand-in: ADR 0058 §3, 0059). The helper goes straight back to waiting.
5. **Limits.** At most two orders at once (the subscription's usage limits); more wait their turn.
   No order starts below 15 GB of free disk; the console says so. An order is stopped after two
   hours (its lease). The folder is deleted when Claude ends, whatever the outcome; logs are kept
   14 days. Render Chromes never outlive their run (`engine/chromes.mjs`).
6. **Prompt injection.** Claude's instructions name only the order's kind; the order's text reaches
   it through the queue's tools, as material. Only the agency-os MCP server is loaded
   (`--strict-mcp-config`): no browser, mail or other connector. Tools outside an allowlist (the
   agency-os tools, the shell, files, web search and fetch) are refused without asking
   (`--permission-mode dontAsk`). The helper token is never handed to Claude.

## Alternatives considered

### Keep the half-hourly check

- **Cons:** up to half an hour before anything starts, which the founder rejected.

### Poll faster (every few seconds)

- **Cons:** thirty times the requests for the same start time; long-polling starts as fast.

### The server calls Claude

- **Cons:** needs a model key and a paid API (ADR 0030), and the server has neither the tools nor
  the footage.

### A Claude session left open waiting

- **Cons:** spends tokens while idle and dies with the app; a plain HTTP wait spends none.

## Consequences

- Orders start within seconds while the computer is on; when it is off they wait, as before.
- One more credential type, hashed and tenant-scoped under FORCE RLS like invitation tokens.
- Claude Code on that computer must stay signed in; if it is not, orders are taken by nobody and the
  helper's log says why.
- Works on production only after this change is deployed there, and the helper is pointed at it.

## How it is enforced

- Helper unit and end-to-end tests (`apps/production-helper/test`): the cap, the disk guard, the
  prompt carrying no order text, the allowlist, the folder removed after Claude ends, the token
  kept out of Claude's environment.
- API and module tests on PostgreSQL 17: token hashing, revocation, the hold answered when an order
  arrives mid-wait, 401 on an unknown token, tenant isolation.
