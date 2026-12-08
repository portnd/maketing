# 0051. Solar Intake engine v1: a LIFF app in the brand's LINE OA that collects a site survey and gives a preliminary estimate

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Founder (sole decision-maker; approved Phase 1 on 2026-12-09), Claude
- **Related:** ACTION_PLAN §8.16; ENGINEERING_STANDARDS §2, §3, §4, §5, §6, §7; ADR
  [0003](0003-fastify-zod-rest-openapi-3-1.md), [0006](0006-temporal-cloud-for-durable-workflows.md),
  [0017](0017-nextjs-react-tailwind-shadcn-frontend.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md), [0032](0032-booking-engine.md) (§5
  customer data sealing), [0048](0048-tenant-member-and-budget-provisioning.md) (a public lookup
  sealed to one row), [0049](0049-business-model-playbooks.md) (`quote_project`,
  `quote_request`), [0050](0050-local-search-engine-v1.md).

## Context

JE Solar (client #2, playbook `quote_project`) sells rooftop solar in Lampang, Chiang Mai, Lamphun,
Phrae and Phayao. A sale starts with a site survey. Before visiting, the engineer needs four
things: where the house is, what the roof looks like, how much electricity the home uses, and how
the household uses it during the day. Today the engineer collects these in a long LINE chat. The
founder wants a button in the brand's LINE Official Account (OA) rich menu. It should open an app
that collects this information in about two minutes and shows the customer a preliminary price at
once.

Forces:

- **Where customers already are.** The OA (@463mykfm) and its rich menu are live, and the rich menu
  tile A ("นัดสำรวจหน้างานฟรี") currently sends a text message. A LIFF app opens inside LINE with no
  install. It can identify the customer through LINE Login and send a message into the OA chat for
  the customer.
- **Usage data.** All five provinces are in PEA's area, so MEA is out of scope. PEA's public
  "Electricity Bill History" page shows up to 6 months of usage for a Contract Account (CA) number
  and a PEA number, with no login (read 2026-12-09:
  https://www.pea.co.th/en/our-services/bill-history). PEA publishes **no API**. Third-party code
  calls the endpoint behind that page. It can change or close at any time, and its terms of use
  are unknown.
- **Roof data.** The Google Solar API has had BASE-quality coverage for residential areas in
  Thailand since 2026-03-25 (release notes). Coverage of Lampang itself is unknown. Roof modelling
  is Phase 2.
- **No object storage.** The stack has no S3 or MinIO (ADR 0026, stage 0). Storing bill photos
  would need new infrastructure and its own ADR.
- **No server-side model calls** (ADR 0030). The system cannot read a bill photo with an LLM on
  its own.
- **An honest number.** The price is a promise made under the brand's name. The estimate must come
  only from figures that JE's engineers set: price per kW, yield, tariff and assumptions. With
  nothing set, the app collects the survey and says an engineer will reply, with no number.
- **Personal data.** The intake holds a home location, a LINE identity, electricity usage and a CA
  number. PDPA requires consent, minimisation and retention. The founder paused PDPA _features_
  (2026-12-02), but the consent this collection needs is part of collecting, not a feature.
- **Standards.** Work that calls an external API runs in Temporal (§7). Inputs are validated with
  Zod. Tenant tables use FORCE RLS. Money is held in satang.

## Decision

### 1. Module `modules/solar-intake`, schema `solar_intake`

Hexagonal like the other engines:

- a pure domain: the estimator, intake validation, reference codes, the status lifecycle and the
  usage-history rules;
- use cases behind ports;
- a Kysely adapter;
- a dependency-free `@agency-os/solar-intake/contract` subpath for the API, the MCP server, the
  Console and the LIFF app.

| Table           | Holds                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels`      | One LIFF app per brand: LIFF id, LINE Login channel id, status (`active` / `paused`)                                                                                        |
| `settings`      | The brand's estimator figures (§4), versioned: every change adds a row, and an estimate records the version it used                                                         |
| `intakes`       | One survey: reference code, sealed LINE user id + HMAC lookup, location, roof type, household answers, consent version and time, estimate snapshot, status, assignee, notes |
| `usage_months`  | Monthly kWh and amount (satang) per intake and month, with source `pea_lookup` / `self_reported`                                                                            |
| `usage_lookups` | A PEA lookup: sealed CA and PEA number, status, attempt count, error code; one per intake                                                                                   |

Every table has these, like ADR 0050:

- `tenant_id` and `brand_id`, FORCE RLS and the tenant policy;
- UUIDv7 ids generated in the application and `timestamptz` columns;
- CHECKs for every closed list and state invariant (for example: `quoted` requires an amount);
- composite foreign keys that keep children inside their brand;
- an index on every foreign key, starting with `tenant_id`.

Location is held as `numeric(9,6)` latitude and longitude, with CHECKs that keep it inside
Thailand's bounding box. The tenant isolation suite covers every table.

### 2. Who the customer is: LIFF ID token, verified on the server

The LIFF app sends LINE's ID token with each call. The API verifies it with LINE's verify endpoint
and requires `aud` to equal the channel's LINE Login channel id and `exp` to be in the future. It
keeps only `sub`, the LINE user id, and never stores a LINE access token.

The user id is sealed with AES-256-GCM. The additional authenticated data names the tenant, brand
and intake, which is the booking scheme from ADR 0032 §5 with its own key. An HMAC of the user id
serves rate limits and "your previous survey" lookups. The display name, picture and email are not
requested.

### 3. Public routes and tenant resolution

- **Routes and access policy.** Routes live under `/v1/public/solar-intake/:liffId/…`. A new
  access policy kind, `liff`, verifies the token before the body is parsed, the same way the
  bearer check works.
- **Tenant resolution.** It works like the invitation lookup (ADR 0048). The path sets
  `app.intake_liff_id` for one transaction. An RLS policy lets the app role read only the channel
  row whose LIFF id matches it. The API then sets `app.tenant_id` from that row.
- **Unknown channels.** A paused or unknown channel answers 404, so the route does not reveal
  which channels exist.
- **Limits.** Rate limits apply per IP and per LINE user HMAC. Bodies are limited to 16 KB.
  Validation is strict Zod, and the error catalog is the existing one.

### 4. The estimator: pure, configured by the brand, ranges not promises

`estimate(input, settings)` is a pure function with property tests. Its inputs:

- average monthly kWh, from PEA months or the customer's bill amount converted with the tariff;
- a daytime-use share chosen from the household answers;
- roof type;
- the planned extra load.

The brand's settings hold:

- yield (kWh per kWp per day);
- panel watt;
- system sizes offered;
- price bands in satang per system size and type (on-grid, hybrid);
- the battery add-on;
- the tariff (PEA residential base rates, Ft, VAT);
- the export rate;
- the daytime shares per answer.

**TO VERIFY** with JE's engineers: every figure in the settings. None are hard-coded.

It returns:

- the recommended size, rounded to the brand's offered sizes;
- the panel count;
- monthly production;
- monthly saving as a range;
- the price band of that size;
- payback as a range of years.

All money is integer satang. The result is labelled "ประเมินเบื้องต้น", and an engineer confirms
it after the survey. If any figure is missing, the estimate is `unavailable` and the app shows the
reply promise instead. A snapshot of the result and the settings version is stored with the
intake.

### 5. PEA usage lookup: opt-in, asynchronous, fail closed

- **Port and adapter.** The port is `UtilityBillHistory` and the adapter is
  `pea-bill-history`. The adapter calls the endpoint behind PEA's public bill-history page with
  the CA and PEA numbers the customer types, then validates the response with Zod.
- **Consent.** The customer ticks a separate box before any lookup is made.
- **Execution.** A Temporal workflow runs each lookup: a 10-second activity timeout, two retries
  and an id per intake, so a double submit starts nothing. The LIFF app polls the lookup status;
  nothing calls PEA inside a request or a transaction.
- **Gate.** The feature is off by default for each tenant (`settings.pea_lookup_enabled`).
- **Failure.** Any failure falls back to the customer's bill amount. Failures include a timeout, a
  changed response, no data and a disabled feature. The intake never fails because of PEA.
- **Tests.** Contract tests use recorded fixtures. A scheduled smoke test needs a real CA that the
  founder supplies.
- **Retention.** The CA and PEA numbers stay sealed, because the engineer needs the CA for PEA
  permit paperwork after a sale.
- **TO VERIFY** (owner: founder): PEA's terms for the page, and a request to PEA for official
  access. If PEA objects, the flag stays off and the fallback is the product.

### 6. Bill photos stay in the LINE chat (Phase 1)

There is no photo upload. The app's last step offers to send the bill in the chat. It closes the
LIFF window and the customer sends the photo in the OA chat, where engineers already work. Storage,
scanning and retention for uploads come with a later ADR.

### 7. The map: Google Maps JavaScript API, fixed-centre pin

- **Picking the house.** The pin stays fixed in the centre of a satellite map, and the customer
  moves the map until the house is under it. The app also offers optional browser geolocation and
  an address search.
- **API key.** The key is restricted by HTTP referrer to the LIFF origin and to the Maps
  JavaScript and Places APIs. It is public by nature and lives in the LIFF app's config.
- **TO VERIFY** (owner: founder): a Google Cloud project with billing, and the key.

### 8. The LIFF app: `apps/liff`, its own origin

- **Stack.** A Next.js app (ADR 0017) on its own origin. Staff Console cookies never share an
  origin with a public page that loads LINE's SDK and Google Maps.
- **CSP and data.** The CSP is strict and allows only those script sources. The app holds no
  secrets and calls only the public routes.
- **Language.** All text is Thai.
- **Steps:** consent → house pin → roof type → electricity (PEA lookup or bill amount) →
  household answers → estimate → preferred survey dates (morning or afternoon, at most three) →
  confirmation with the reference code.

### 9. Telling the engineer

- **Into the OA chat.** On submit, `liff.sendMessages` (scope `chat_message.write`) posts a short
  summary with the reference code, such as `JE-7K3QX`, from the customer into the OA chat. The
  engineer sees it in the LINE OA Manager app and can match the chat to the intake. The message
  holds no CA number.
- **In Agency OS.** An outbox event, `solar_intake.intake_submitted`, carries ids only. Staff see
  intakes in the API (`solar_intake.read` / `solar_intake.manage`), the Console and a read-only MCP
  tool.
- **Lifecycle.** Status moves through `new → contacted → survey_scheduled → surveyed → quoted →
won | lost`, with `withdrawn` for the customer's request. Staff set it.

### 10. Consent, catalog and retention

- **Consent.** The consent text is versioned in the contract, and the intake stores the version
  and time. A separate consent covers the PEA lookup.
- **Data catalog.** Rows cover location, LINE id, usage, CA and PEA numbers, and answers.
- **Retention (TO VERIFY with the founder before launch).** The proposal: intakes that never reach
  `quoted` are deleted 12 months after the last change. The deletion job ships before the channel
  goes live for the public.

### 11. Rollout

The work ships in small PRs, each with its tests:

1. this ADR, the domain and the contract;
2. the migration, adapter, use cases and staff API;
3. the LIFF verification, public routes and PEA workflow;
4. `apps/liff`;
5. the Console list and the MCP tool.

The channel goes live for JE after three things: the figures are set, the founder approves the
consent and retention text, and stage 0 has the LIFF origin. Going live means changing rich menu
tile A from text to the LIFF URL.

## Alternatives considered

### A form tool (Google Forms, Typeform) linked from the rich menu

- **Pros:** live in an hour.
- **Cons:** no map pin, no PEA lookup and no instant estimate. Data lands outside Agency OS with no
  RLS, audit or consent record. It does not show the customer who they are talking to.
- **Why not chosen:** it misses the purpose. The engineer gets the same incomplete chat, only in a
  spreadsheet.

### The LIFF pages inside `apps/console`

- **Pros:** no new app or container.
- **Cons:** a public customer page that loads third-party scripts would share an origin, cookies
  and CSP with the staff console.
- **Why not chosen:** security first (§1). The extra container is a small cost.

### A LINE MINI App

- **Pros:** listed in LINE, and it opens without the OA as a friend.
- **Cons:** it needs LINE's review and has extra requirements. The LIFF code is reusable as a MINI
  App later.
- **Why not chosen:** LIFF ships first. The same code moves to a MINI App when JE wants listing.

### Calling PEA inside the submit request

- **Pros:** simpler code, and the result shows a second sooner.
- **Cons:** it breaks §7, ties the API's latency to a third-party page and blocks submit when PEA
  is down.
- **Why not chosen:** a workflow plus polling gives the same experience and fails safely.

## Consequences

### Positive

- The engineer gets location, roof type, six months of usage and household answers before the
  first call. The customer sees a number in about two minutes.
- Every figure behind the number belongs to the brand and is versioned, so an old estimate can be
  explained.
- The LINE verification, public-route policy and LIFF app are reusable by other clients'
  engines, such as booking for client #1.

### Negative

- The PEA lookup depends on an undocumented endpoint and may stop working; the fallback carries
  the product.
- A new public surface, a new origin and a new container mean more to secure and run (threat model
  updated).
- Bill photos live in LINE until an upload ADR exists.

### Risks and follow-ups

| Item                                                                           | Owner            | When                    |
| ------------------------------------------------------------------------------ | ---------------- | ----------------------- |
| JE's estimator figures (yield, panel watt, sizes, price bands, tariff, shares) | Founder + JE     | before go-live          |
| PEA terms for the bill-history page; ask PEA for official access               | Founder          | before enabling lookup  |
| Google Cloud project, billing and a referrer-restricted Maps key               | Founder          | before PR 4 is deployed |
| LINE Developers: a LINE Login channel and LIFF app linked to @463mykfm         | Founder + Claude | before PR 3 is deployed |
| Consent text and the 12-month retention for unquoted intakes                   | Founder          | before go-live          |
| Solar API coverage of Lampang (Phase 2: roof outline and panel layout)         | Claude           | Phase 2                 |
