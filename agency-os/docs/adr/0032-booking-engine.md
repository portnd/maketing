# 0032. Booking Engine v1: no double booking in the database, encrypted customers, reminders as events

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §3.3, §4.4, §8.4; ENGINEERING_STANDARDS §3, §4, §5, §6;
  ADR [0004](0004-aurora-postgresql-with-pgvector-and-rls.md),
  [0006](0006-temporal-cloud-for-durable-workflows.md),
  [0014](0014-secrets-manager-and-kms-envelope-encryption.md),
  [0028](0028-data-foundation-analytics-warehouse-and-credential-vault.md),
  [0030](0030-agent-chat-over-mcp-as-the-reasoning-layer.md).

## Context

Client #1 sells sound healing sessions at customers' homes in Bangkok (B2C) and workshops for
companies (B2B). Bookings today are arranged by hand in chat. ACTION_PLAN §8.4 asks for v1:
services, providers, availability, service areas and travel time, booking, rescheduling and
cancelling, a cancellation policy, and reminders; deposits wait for the payment provider (C9).
Its definition of done is strict: **zero double bookings, enforced by an exclusion constraint and
property-based tests**, and **customer addresses encrypted and visible only to the people
assigned**. §3.3 adds that a provider is sent to a home only for a known customer.

Since ADR 0030 the AI work happens in Claude chat over MCP; Agency OS stores the data and enforces
the rules. A chat may look for slots and ask for a booking, but a person confirms (§4.4: confirming
a booking is L2, act with approval).

## Decision

### 1. A module, `modules/booking`, and a schema, `booking` (migration 0019)

Tables, all with `tenant_id`, ENABLE + FORCE RLS and a tenant policy: `settings` (the
cancellation policy per brand), `services`, `providers`, `provider_services`, `areas`,
`weekly_hours`, `time_off`, `customers`, `bookings`, `reminders`. Composite foreign keys carry
`(tenant_id, brand_id, id)`, so a booking cannot point at another brand's service, provider, area
or customer even if a bug passes the id. The application role has no DELETE on bookings,
customers or the catalogue: services, providers and areas are deactivated (`active = false`) and
bookings are cancelled, because history keeps pointing at them. Money is `price_minor` (satang)
with a currency code; a booking stores the price at the time it was made.

### 2. Time

Times are `timestamptz`; working hours are an ISO weekday and minutes after local midnight in
`Asia/Bangkok`. Bangkok is UTC+7 without daylight saving, but the domain converts through the IANA
zone (`Intl`), never a hard-coded offset, so another zone or a tz database change needs no code
change. The availability calculator is pure: service, area, the providers' weekly hours, time off
and existing bookings in; free slots out, on a 15-minute local grid. Every write re-checks the
requested slot with the same function (`checkSlot`); starts must be on a 5-minute mark.

### 3. Travel: a per-area buffer, not a zone matrix

Each area has one `travel_minutes` value: the one-way time to get there. A session holds the
provider for **travel there + duration + service buffer + travel back** (`bookings.blocked`). The
whole blocked period must fit inside one working window (working hours include travel). Two
back-to-back home sessions in neighbouring districts therefore get a full return trip between
them, which is conservative: it may hide a slot a dispatcher would accept, never offer one that
cannot be reached. A zone-to-zone matrix is the next step if utilisation shows the gap matters.

### 4. No double booking, enforced in PostgreSQL

```sql
CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
  tenant_id WITH =, provider_id WITH =, blocked WITH &&
) WHERE (status <> 'cancelled')
```

`btree_gist` (a trusted extension since PostgreSQL 13, created in the `extensions` schema like
pgvector) gives GiST equality on uuid. The use case checks the slot first for a precise answer,
but the constraint settles races: concurrent inserts either wait and fail with `23P01` or deadlock
(`40P01`, then retried once or twice and refused as busy). Both become `CONFLICT` (HTTP 409). A
requested booking holds its slot like a confirmed one, so a chat request cannot be overtaken.
Weekly windows of one provider and weekday cannot overlap either (a second exclusion constraint).

### 5. Customer personal data: encrypted by the API

Names, phone numbers, LINE IDs and home addresses are personal data (PDPA) and, for home
sessions, a safety matter. They are stored only in `customers.personal_data`:

- **AES-256-GCM** with a random 12-byte nonce; the additional authenticated data names the tenant,
  brand and customer, so a ciphertext copied into another row or tenant fails to open. `key_id`
  is stored with it. Keys come from `BOOKING_DATA_KEYS` (`id:base64`, 32 bytes each,
  comma-separated during a rotation) and `BOOKING_DATA_ACTIVE_KEY_ID`, the same shape as the vault
  keys, generated on the server by `infra/internal/generate-env.sh`. Only the API holds them.
- **Lookup without plain text:** `phone_lookup` and `line_id_lookup` are HMAC-SHA256 of the
  normalised value (phone in E.164) under `BOOKING_LOOKUP_KEY`, with the tenant and brand in the
  input, so equal numbers in two brands do not match.
- **Who reads it:** creating a customer needs `booking.write` and returns the id only. Reading
  needs the new permission `booking.customer.read` (ops, the client admin, the agency owner) and
  writes a `booking.customer_read` audit event per customer revealed, in the same transaction.
  Phone search is a POST so numbers never appear in URLs or access logs. Without keys (local
  development only; production config requires them) customer routes fail closed with
  `CONFIG_INVALID`: data is never stored unencrypted.
- Bookings carry a `customer_id` only. MCP never sees customers' personal data in v1.

Why application-level and not only disk encryption: a database dump, a read replica or a
mis-granted role must not reveal addresses. Why AES with keys in configuration and not the vault's
envelope (ADR 0028): the API must both seal and open on every read, and the vault is designed so
the API can seal but not open. On AWS the data keys move to KMS-wrapped keys (ADR 0014).

### 6. Events through the outbox, ids only

`booking.requested`, `booking.confirmed`, `booking.rescheduled`, `booking.cancelled`,
`booking.completed`, `booking.no_show` and `booking.reminder_due`, written in the same transaction
as the change, payload `{ bookingId, brandId }` (plus the reminder `kind`). Consumers re-read what
they need with their own permissions. Every change is also audited (`booking.booking_*`,
`booking.service_*`, …) with non-personal metadata.

### 7. Reminders: recorded by a schedule, sent by the Conversation Engine

A Temporal schedule starts `bookingRemindersDue` every 5 minutes. As the worker's system role it
reads four columns of confirmed bookings starting within 24 hours (a dedicated RLS policy), then in
each tenant's scope re-checks the booking and records the due reminder (24 h, or 2 h in the last two
hours) in `booking.reminders`, unique per booking, kind and session start, and publishes
`booking.reminder_due`. Repeated or overlapping runs add nothing; a rescheduled booking gets
reminders for its new time. Sending (LINE) is the Conversation Engine's job and will subscribe to
the event: the seam is the event, not a function call.

### 8. Lifecycle, policy and surfaces

- Statuses: `requested` → `confirmed` → `completed` | `no_show`; `requested` | `confirmed` →
  `cancelled`. Confirming needs a customer (a CHECK constraint says so too). Completed and no-show
  only after the start. Cancellation takes a reason from a closed list; it is flagged late when it
  comes less than the brand's `late_cancellation_hours` (default 24) before the start. Fees wait for
  C9.
- Permissions: `booking.read` (everyone on the account except creative), `booking.write` and
  `booking.manage` (ops, the client admin, the agency owner), `booking.customer.read` (the same);
  matrix tests cover every role × route.
- API: 28 routes under `/v1/tenants/:t/brands/:b/booking/…`. Console: the brand tab "การจอง".
  MCP: `list_booking_services`, `find_available_slots`, `list_bookings` (customer id only) and
  `create_booking_request`, which always creates a request with channel `chat`.

## Alternatives considered

### Prevent overlaps in code only (lock, then check)

- **Pros:** no extension, simpler schema.
- **Cons:** every writer must take the same lock; a missed path or a manual fix double-books.
- **Why not chosen:** §8.4 requires the database to enforce it; a constraint holds for every writer.

### Encrypt in PostgreSQL (pgcrypto) or rely on disk encryption

- **Pros:** less application code.
- **Cons:** pgcrypto puts keys in SQL text and logs; disk encryption does not protect dumps,
  replicas or a wrong grant.
- **Why not chosen:** the key must never reach the database.

### A zone-to-zone travel matrix now

- **Pros:** tighter schedules.
- **Cons:** n² values to maintain before we know the provider routes; easy to get wrong.
- **Why not chosen:** v1 data is too thin; the per-area buffer is safe and simple (revisit below).

### One Temporal workflow per booking with timers

- **Pros:** reminders exactly on time.
- **Cons:** the API would need a Temporal client; reschedules and cancellations need signals.
- **Why not chosen:** a 5-minute scan with a uniqueness key is simpler, idempotent and catches up.

## Consequences

### Positive

- Double booking is impossible regardless of the caller (Console, chat, a future LINE flow).
- A database leak does not reveal customers; every reading of their data is attributable.
- Downstream engines (LINE lifecycle, conversions, review requests) can start from events.

### Negative

- The API holds the data keys; losing them loses customers' data (backup with the vault key).
- `btree_gist` must be allowed by the database provider (it is a trusted extension; **TO VERIFY**
  on DigitalOcean Managed PostgreSQL before the stage 1 move, Founder, W1).
- The per-area buffer can under-use providers on dense days.
- Duplicate customers are possible (no dedupe in v1); merging is manual.

## How it is enforced

- Migration 0019 (Squawk-linted): the exclusion constraints, composite foreign keys, CHECKs (the
  customer-before-confirmation rule, cancellation consistency, minute steps), RLS and grants; the
  tenant isolation suite covers every `booking` table, and the system role's single policy.
- Tests: fast-check properties (the calculator never offers an overlapping or out-of-hours slot;
  racing requests never store overlaps), Testcontainers integration (the constraint rejects with
  23P01, ciphertext never contains plain text, a moved ciphertext does not open, RLS), auth matrix
  for every role × route, the Temporal workflow with replay.
- Config: production refuses to start without the booking keys.

## Revisit triggers

- Provider utilisation below 60 % on days with unmet demand: add a zone-to-zone matrix.
- C9 (payment provider) is chosen: deposits, fees for late cancellations and refunds.
- The Conversation Engine starts: subscribe to `booking.reminder_due` and add LINE identity linking.
- A brand outside Asia/Bangkok, or a provider working across midnight.
- The move to AWS (ADR 0014): wrap the data keys with KMS.
