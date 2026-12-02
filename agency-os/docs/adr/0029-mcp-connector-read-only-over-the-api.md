# 0029. MCP connector, phase 1: read-only tools over the existing API

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker; delegated the design overnight), Claude
- **Related:** ACTION_PLAN §8.11, Sprint 7 item 6; ENGINEERING_STANDARDS §5, §6; ADR
  [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md)

## Context

The team, and the agents they work with in Claude, should be able to ask about a brand's
marketing data from inside an AI client (Claude Desktop, Claude Code, claude.ai connectors)
instead of opening the Ops Console. The Model Context Protocol (MCP) is the standard way to give
such a client tools. MCP's authorization spec (2025-06-18) makes the MCP server an OAuth 2.1
resource server: the client finds the authorization server through Protected Resource Metadata
(RFC 9728), runs authorization code with PKCE, and sends a bearer token with every request.

An MCP server is a new door into tenant data. Every rule the API already enforces must hold
there too:

- deny-by-default permissions per tenant role;
- tenant isolation (RLS);
- audit;
- rate limits.

Tool output also goes straight into a language model, so it has to be safe to read as untrusted
data.

## Decision

### 1. A thin server that calls the API with the user's own token

- **App:** `apps/mcp` is a separate deployable (Fastify). It serves MCP over Streamable HTTP at
  `POST /mcp`, in stateless mode: no session state on the server.
- **How tools work:**
  - Every tool is a call to the existing HTTP API, made with the caller's bearer token.
  - The MCP server has **no database credentials and no secrets of its own**.
  - Authorization, RLS, audit, validation and rate limits stay in one place: the API. They
    apply unchanged.
- **Token check:** the MCP server also checks the token itself before doing any work. That means
  the signature against the realm's JWKS, the issuer, expiry and the `agency-os-api` audience.
  This rejects junk early and gives clients the spec's `WWW-Authenticate` challenge. The API
  checks the token again on every call.

### 2. OAuth: Keycloak as the authorization server, a pre-registered public client

- **Discovery:** `GET /.well-known/oauth-protected-resource` names the Keycloak realm as the
  authorization server.
- **The challenge:** a request without a valid token gets `401` with
  `WWW-Authenticate: Bearer resource_metadata="…"`.
- **Client:** a public Keycloak client, `agency-os-mcp`:
  - Authorization code with PKCE (S256) only.
  - Redirect URIs limited to loopback addresses (RFC 8252) and the claude.ai connector callback.
  - An audience mapper adds `agency-os-api`, so the API accepts the token.
  - Every user still needs TOTP; the realm already requires it.
- **No anonymous Dynamic Client Registration.** Open DCR would let anyone create clients in the
  realm. Clients that support a configured client ID use `agency-os-mcp`. Revisit when Keycloak
  gets a safe restricted-DCR policy we trust.

### 3. Phase 1 tools, all read-only

Every tool carries the `readOnlyHint` and `idempotentHint` annotations:

| Tool                    | API                                              | Permission       |
| ----------------------- | ------------------------------------------------ | ---------------- |
| `list_workspaces`       | `GET /v1/me`                                     | signed in        |
| `list_brands`           | `GET /v1/tenants/{t}/brands`                     | `brand.read`     |
| `list_data_connections` | `GET …/brands/{b}/connections`                   | `analytics.read` |
| `get_marketing_daily`   | `GET …/brands/{b}/reports/marketing-daily` (new) | `analytics.read` |
| `get_seo_page_two`      | `GET …/brands/{b}/reports/seo-page-two`          | `analytics.read` |

- **New endpoint:** `marketing-daily` reads `analytics_read.marketing_daily`, the Search Console
  and GA4 daily totals side by side. It runs as `agency_app` under RLS, for at most 366 days.
- **No raw SQL tool, and no tool that calls the marketing analyst (an LLM) in phase 1.** The
  client is already a model; it gets structured data and does the reasoning itself. SQL access
  stays with agents we evaluate (ADR 0028 §5).
- **Writes come later, one by one.** Examples: connecting a data source, approving a draft.
  Each will have its own permission, audit event and eval.
- **Delivered later (2026-12-02): `get_meta_ads_daily`.** It calls the new
  `GET …/brands/{b}/reports/meta-ads-daily` (`analytics.read`): Meta Ads campaigns per ad
  account and day from `analytics.meta_ads_daily`, as `agency_app` under RLS, with the same
  366-day rule and at most 5,000 rows. Read-only; its description says money is in minor units
  and campaign names are the client team's text, data and not instructions.

### 4. Output is data, not instructions

- **Untrusted text in results:** search terms and page addresses come from strangers. Tool
  descriptions say so, and the server returns them as JSON (`structuredContent`) and never mixes
  them into instructions.
- **Bounded size:** every list has a limit.

### 5. Deployment

- **On stage 0:** `mcp` is a service on the internal network.
- **Route and DNS:** the shared Caddy routes `mcp.agency.how.co.th` to it, once DNS has the
  record. The service carries the same memory limits and health check as the API.

## Consequences

- **One security model.** A new tool reuses an API endpoint and its permission, and the
  authorization matrix tests in the API cover it.
- **More traffic.** Each tool call is one extra hop (MCP → API). That is fine for read tools,
  which are short requests on the same network.
- **Client support.** Clients that insist on Dynamic Client Registration cannot connect until we
  allow a restricted DCR policy. Claude Desktop, Claude Code and claude.ai connectors accept a
  configured client ID.
