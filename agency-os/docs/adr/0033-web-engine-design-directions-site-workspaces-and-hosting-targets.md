# 0033. Web Engine: design directions as data, one site workspace per brand, pluggable hosting targets

- **Status:** Accepted (2026-12-02, founder decision D9); the research stage is amended by
  [0035](0035-research-sources-and-insight-model.md) (2026-12-03)
- **Date:** 2026-12-02
- **Deciders:** Founder (approved 2026-12-02, D9), Claude
- **Related:** ACTION_PLAN §8.14 (new), §8.5, §8.6, §8.11, §9.5; ENGINEERING_STANDARDS §2, §3, §5, §7; ADR [0016](0016-provider-abstraction-for-creative-generation.md), [0017](0017-nextjs-react-tailwind-shadcn-frontend.md), [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md), [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md), [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md)

> **Amended by [ADR 0035](0035-research-sources-and-insight-model.md) (2026-12-03).** The research
> stage that comes before design (ACTION_PLAN §8.15.4) has its own decision. It covers the research
> sources and their verified conditions, the evidence → finding → persona model in `modules/insight`,
> the `insight.persona` confirmation gate, and how the Research Dossier and the
> `research_approved` / `personas_confirmed` launch gates read that model. The design directions in
> §3 below must cite confirmed personas.

## Context

The Founder set these requirements on 2026-12-02:

1. Agency OS produces several enterprise-quality, production-ready website designs that promote a
   brand, built from what Brand Brain already holds.
2. The client sees each design as a whole, clearly enough to compare and decide.
3. Once the client decides, the system creates a workspace dedicated to that brand's website. The
   workspace stays connected to Agency OS, which keeps creating and managing the site's content.
4. The site runs on a server we create, or on the client's existing server.

Forces:

- **A website is public, permanent and carries the brand's name.** Medical claims (risk R2), PDPA
  consent, accessibility, search performance and defacement all matter more here than in a draft.
- **ADR 0030:** reasoning happens in Claude chat through MCP tools. Agency OS validates, stores,
  enforces permissions and runs approvals. Server-side model calls are optional.
- **ADR 0026:** stage 1 runs on DigitalOcean SGP1 behind Cloudflare.
- **Inputs available:** Brand Brain holds the approved profile (offers, prices, areas, voice,
  guardrails). The creative registry for images and video is planned for Sprint 8.
- **Nothing like this exists yet.** Local Search plans area pages (§8.6), and the Content Engine
  produces posts, not pages.

## Decision

### 1. A design is data, never generated code

- **A `DesignDirection` is a Zod-validated spec:**
  - concept and rationale, linked to audiences in the approved profile;
  - design tokens in the W3C Design Tokens (DTCG) format: colour, typography, spacing, radius,
    elevation and motion;
  - imagery direction: asset ids from the creative registry, or briefs for generation (ADR 0016);
  - page compositions: ordered sections from the site-kit catalogue, each with a variant and
    content slots.
- **Only reviewed `@agency-os/site-kit` components render it.** The model never writes HTML, CSS
  or JavaScript that runs. Copy is plain text or a restricted Markdown subset, sanitised at
  render time.
- **Why:**
  - the quality floor (accessibility, performance, Thai typography) is built and tested once;
  - model output cannot inject scripts into a public site;
  - injected instructions in brand material can at most produce odd copy, and approval catches it;
  - every site can be upgraded with a package release.
- **Variety** comes from tokens, section variants, layout and imagery. The catalogue grows with
  each client.

### 2. `packages/site-kit`: one tested component library for every brand site

- **Built on ADR 0017's stack.** Tokens compile to CSS variables. Pages are statically generated.
- **Section catalogue v1:**
  - hero, value propositions, offers with prices, pricing table;
  - testimonials, FAQ, practitioners/team;
  - service areas, corporate (B2B), booking/lead call to action;
  - article, contact/map, and a footer with legal links.
- **Page templates v1:** home, service, area, about, corporate, article, privacy notice.
- **Every section has:**
  - a typed content schema;
  - fixtures in Thai and English;
  - visual regression and axe tests (WCAG 2.2 AA).
- **Built in:**
  - schema.org JSON-LD (`LocalBusiness`, `Service`, `FAQPage`), sitemap, robots and Open Graph tags;
  - a consent banner, with analytics loaded only after consent;
  - a strict Content-Security-Policy and security headers;
  - forms that post to Agency OS.
- **Budgets in CI on mobile fixtures:** Lighthouse ≥ 95 for performance, accessibility, best
  practices and SEO.
- **Field targets once live, at p75:** LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms.
- **Releases** follow semver and go to a private package registry. **TO VERIFY** (Marketing
  Engineer, Web sprint 1): GitHub Packages or an alternative.

### 3. Design review: directions → automated checks → internal curation → client board

1. **Drafting.** The chat drafts directions with the MCP prompt `draft_design_directions`. The
   prompt reads the approved profile and assets, and the chat saves each direction with the tool
   `save_design_direction_draft`. The default is 3 directions per round, with at most 2 revision
   rounds in the standard package (pricing, §9.2).
2. **Automated checks on save.** A direction that fails any check is stored as
   `rejected_by_checks`, with reasons, and is never shown to a client.
   - Schema validation.
   - A contrast check of every token pair in use: at least 4.5:1 for body text and 3:1 for large
     text.
   - The worker renders the key pages (home, one service, corporate) at 390, 768 and 1,440 px with
     Playwright, then runs axe and Lighthouse on the render.
   - The claims checker runs on all copy.
3. **Curation.** The Creative Director approves each direction for the client, or sends it back,
   in the Ops Console.
4. **Client board.** One page per round shows the directions side by side. For each direction:
   - concept and rationale;
   - a palette and type specimen;
   - full-page screenshots at each breakpoint;
   - a live, clickable preview of the rendered pages.

   Previews sit behind Keycloak sign-in for the client's users, with `noindex`, no analytics and
   short-lived signed asset URLs.

5. **Decision.** The client decides through the existing approvals module, with approval kind
   `web.design_direction.select`. The decider must be a `client_approver` or `client_admin`.
   Comments per direction are kept, and the decision is audited.

### 4. One site workspace per brand website

When a direction is selected, the Temporal workflow `provisionSiteWorkspace` creates:

1. **A `web.sites` record:** tenant, brand, the selected direction version, domains, hosting target
   and status.
2. **A private Git repository** created from `templates/brand-site` through a GitHub App on the
   agency's organisation.
   - The App is limited to the repositories it creates. **TO VERIFY** (Marketing Engineer, Web
     sprint 2): the narrowest permissions GitHub Apps allow for this.
   - The repository pins `@agency-os/site-kit` and holds a snapshot of the direction's tokens and
     the site config. It never holds content or secrets.
   - Renovate upgrades site-kit in it.
3. **Staging and production environments,** each with its own deploy target.
4. **A per-site, read-only token** for the Content Delivery API.
5. **Site permissions** for editing, approving and publishing (table below).

**Why a repository per site:**

- builds and failures stay isolated per site;
- rollback works per site;
- the client can be handed a working site at the end of the contract (D11);
- the client-server targets need an artifact that can be built.

### 5. Agency OS stays the source of truth for content

- **Schema `web`** (`tenant_id`, FORCE RLS, UUIDv7), with these tables:
  - `sites`;
  - `design_directions`, versioned;
  - `pages` and `page_versions`, whose sections JSON is validated against site-kit's content
    schemas;
  - media references into the creative registry;
  - `deploy_targets`, with credentials sealed in the vault (ADR 0028);
  - `deployments`, recording status, commit, artifact hash, who and when;
  - `redirects`.
- **Publishing flow:**
  1. The chat drafts a page through MCP (`save_page_draft`), or staff edit it in the Console.
  2. The claims checker, schema validation and a link check run.
  3. A person approves the page (approval kind `web.page.publish`, autonomy L1).
  4. The outbox emits `web.page.published`.
  5. The `publishSite` workflow triggers a build in the site repository. The build fetches
     published content from the Content Delivery API and produces static output.
  6. The deploy adapter ships the output, then a smoke test runs (status, key text, headers).
  7. The deployment is marked live. If the deploy or the smoke test fails, the workflow rolls back
     to the last good deployment.
- **Content Delivery API:** `GET /v1/sites/{siteId}/content`.
  - It returns published content only, never drafts or personal data.
  - It needs the per-site token, is read-only and is cached by Cloudflare.
- **Forms on the site:**
  - They post to a public endpoint scoped to the site.
  - The endpoint is rate-limited and uses Cloudflare Turnstile against bots.
  - Consent is recorded with each submission.
  - Personal data follows the Booking/CRM rules (field encryption for home addresses).
- **Measurement:** GA4 and Search Console are wired by default and synced into `analytics`
  (ADR 0028).

### 6. Hosting targets behind one `DeployTarget` port

| Target              | Use when                                | How                                                                                                                                                                                         | Content management                                   |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `managed` (default) | We host                                 | Static output goes to one DigitalOcean App Platform static-site app per site, behind Cloudflare (DNS, TLS, WAF). The client's domain points to it by CNAME or a Cloudflare custom hostname. | Full                                                 |
| `client_static`     | The client has their own server/hosting | Upload the build over SFTP/rsync with SSH keys to a chrooted, deploy-only user, or to an S3-compatible bucket. The switch is atomic: upload a release directory, then swap.                 | Full                                                 |
| `client_git`        | The client runs their own CI/CD         | Push to a branch of the client's repository; their pipeline deploys                                                                                                                         | Full (the client owns the deploy)                    |
| `client_cms`        | The client keeps an existing CMS        | Sync published pages through the CMS API (WordPress first, with a least-privileged application password)                                                                                    | Content only. Full design needs our generated theme. |

- **TO VERIFY** (Marketing Engineer, Web sprint 2):
  - App Platform limits on apps and custom domains per team, and the cost per site;
  - the cost of Cloudflare custom hostnames.
- **Client credentials:**
  - We ask for a deploy-only credential, never root or admin passwords.
  - Credentials are sealed in the vault on entry and decrypted only in the worker for the deploy
    step. Every use is audited.
  - A checklist tells the client's admin how to create a user limited to the web root.
- **Client-server targets** deploy into systems we do not control. The contract states that their
  uptime and security stay with the client (§9.5).

### 7. Permissions and autonomy

| Permission           | Granted to                                                    |
| -------------------- | ------------------------------------------------------------- |
| `web.read`           | every role                                                    |
| `web.write`          | `agency_owner`, `strategist`, `creative`, `client_admin`      |
| `web.design.curate`  | `agency_owner`, `creative`                                    |
| `web.design.select`  | `client_admin`, `client_approver`                             |
| `web.publish`        | `agency_owner`, `creative`, `client_admin`, `client_approver` |
| `web.targets.manage` | `agency_owner`, `client_admin`                                |

- **Design directions:** the Creative Director curates them. The client decides.
- **Page publishing:** L1. A person approves every publish. The only automatic action is rollback.
- **Kill switch:** each site has a freeze switch that stops publishing.

## Alternatives considered

### The model writes full HTML/React code for each design

- **Pros:** unlimited variety.
- **Cons:**
  - every site becomes a unique codebase to secure, test, keep accessible and patch;
  - model output would run on a public site;
  - quality varies from run to run.
- **Why not chosen:** it cannot hold an enterprise quality floor or be maintained across many
  clients.

### An off-the-shelf builder (Webflow, Framer, WordPress multisite) as our managed platform

- **Pros:** mature editors, and fast to start.
- **Cons:**
  - per-site licences;
  - content lives outside Agency OS, beyond our approvals, claims checks and RLS;
  - another data processor (R11).
- **Why not chosen:** we would run a second content system. A CMS the client already uses is
  supported as the `client_cms` target.

### One multi-tenant renderer serving every brand site from the database

- **Pros:** one deploy, instant updates, lower cost.
- **Cons:**
  - one bug or defacement reaches every client;
  - nothing to hand over;
  - the client-server targets are impossible.
- **Why not chosen:** blast radius, and no handover. Revisit past 50 managed sites.

### A headless CMS SaaS (Contentful, Sanity) as the content store

- **Pros:** a polished editing UI.
- **Cons:** a third data processor, and content split away from Brand Brain and approvals.
- **Why not chosen:** Agency OS already has the content model, approvals and audit.

## Consequences

### Positive

- One quality floor (accessibility, performance, security) for every client site.
- Claims checks, approvals and audit are reused for public content.
- Both hosting modes are supported, and the client can leave with a working repository.
- Site traffic and conversions flow into `analytics` and can be measured against the baseline.

### Negative

- Site-kit is a sizable upfront build before the first design reaches a client.
- The catalogue bounds variety. Tokens and variants help, and the catalogue grows over time.
- Each site adds a repository, CI minutes, Renovate PRs and an App Platform app to run.
- Client-server targets deploy into systems we do not control.
- `client_cms` gives partial design fidelity.

## How it is enforced

- **Boundaries:** dependency-cruiser keeps `modules/web` on its ports, and site-kit depends only
  on the published content-schema package.
- **Markup:** a Semgrep rule, with rule tests, bans `dangerouslySetInnerHTML` in site-kit outside
  the sanitised Markdown renderer.
- **One schema source:** the same `DesignDirection` and section schemas serve the API, MCP tools
  and site-kit.
- **Quality budgets:** site-kit CI runs visual regression, axe and the Lighthouse budgets. The
  template repository's CI runs the same budgets on build output.
- **Isolation and permissions:** the isolation suite covers schema `web`, and permission tests
  cover every role × endpoint × MCP tool.
- **Publishing path:** tests prove that publishing happens only through approval → outbox →
  workflow. There is no direct deploy endpoint.
- **Deploy adapters:** contract tests run against SFTP and MinIO containers (Testcontainers).

## Revisit triggers

- Three times in a quarter, a client needs a design the catalogue cannot express. Then expand
  the catalogue or allow reviewed custom sections.
- Managed sites pass 50, or App Platform limits or cost per site become a constraint. Then
  evaluate a multi-tenant renderer or another static host.
- A required section cannot meet the Lighthouse budget.
- The platform moves to AWS (ADR 0026 trigger). Then the managed target becomes S3 + CloudFront.
