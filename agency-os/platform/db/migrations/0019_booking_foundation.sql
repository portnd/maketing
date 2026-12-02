-- Booking Engine v1 (ADR 0032, ACTION_PLAN §8.4), owned by modules/booking:
--   settings          one per brand: the cancellation policy
--   services          what a brand sells by the session (duration, buffer, price, audience)
--   providers         practitioners, and provider_services: which services each one delivers
--   areas             service areas (Bangkok districts) with a travel time to reach them
--   weekly_hours      a provider's recurring working hours (Asia/Bangkok local time)
--   time_off          a provider's absences (timestamptz ranges)
--   customers         personal data, encrypted by the application (AES-256-GCM), with keyed
--                     hashes for lookup by phone or LINE id; never stored in plain text
--   bookings          one session: who, what, where, when; `blocked` is the provider's time
--                     including travel and buffer, and no two active bookings of a provider
--                     may overlap (exclusion constraint)
--   reminders         reminders recorded as due (24 h and 2 h before), one per booking time
--
-- Composite foreign keys carry tenant_id AND brand_id, so a booking can never point at another
-- tenant's (or another brand's) service, provider, area or customer, even if a bug passes the id.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- GiST equality on uuid/int columns for the exclusion constraints below. Trusted extension
-- (PostgreSQL 13+): the migration owner can create it without superuser.
CREATE EXTENSION btree_gist WITH SCHEMA extensions;
COMMENT ON SCHEMA extensions IS 'PostgreSQL extensions (pgvector, btree_gist).';

CREATE SCHEMA booking;
COMMENT ON SCHEMA booking IS 'Booking Engine: catalogue, schedules, customers, bookings (modules/booking, ADR 0032).';
REVOKE ALL ON SCHEMA booking FROM PUBLIC;
GRANT USAGE ON SCHEMA booking TO agency_app;

-- ---- Settings ---------------------------------------------------------------------------

CREATE TABLE booking.settings (
  id                      uuid        PRIMARY KEY,
  tenant_id               uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id                uuid        NOT NULL,
  late_cancellation_hours bigint      NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_brand_key UNIQUE (tenant_id, brand_id),
  CONSTRAINT settings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- Up to 30 days' notice; 0 means no cancellation is ever late.
  CONSTRAINT settings_late_cancellation_hours_range CHECK (late_cancellation_hours BETWEEN 0 AND 720)
);

-- ---- Catalogue --------------------------------------------------------------------------

CREATE TABLE booking.services (
  id               uuid        PRIMARY KEY,
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid        NOT NULL,
  name             text        NOT NULL,
  duration_minutes bigint      NOT NULL,
  buffer_minutes   bigint      NOT NULL DEFAULT 0,
  price_minor      bigint      NOT NULL,
  currency         text        NOT NULL,
  audience         text        NOT NULL,
  active           boolean     NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- Target of the composite foreign keys (same tenant AND same brand).
  CONSTRAINT services_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT services_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT services_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  -- Slots step in 5-minute units; a session runs at most 12 hours.
  CONSTRAINT services_duration_range CHECK (duration_minutes BETWEEN 5 AND 720 AND duration_minutes % 5 = 0),
  CONSTRAINT services_buffer_range CHECK (buffer_minutes BETWEEN 0 AND 240 AND buffer_minutes % 5 = 0),
  CONSTRAINT services_price_non_negative CHECK (price_minor >= 0),
  CONSTRAINT services_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT services_audience_valid CHECK (audience IN ('b2c', 'b2b'))
);
CREATE UNIQUE INDEX services_brand_name_key ON booking.services (tenant_id, brand_id, lower(name));

CREATE TABLE booking.providers (
  id           uuid        PRIMARY KEY,
  tenant_id    uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id     uuid        NOT NULL,
  display_name text        NOT NULL,
  active       boolean     NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT providers_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT providers_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT providers_display_name_length CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 100)
);
COMMENT ON TABLE booking.providers IS
  'Practitioners. display_name is a work name shown to the team (PII-light: no contact data).';
CREATE UNIQUE INDEX providers_brand_name_key ON booking.providers (tenant_id, brand_id, lower(display_name));

CREATE TABLE booking.provider_services (
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id    uuid        NOT NULL,
  provider_id uuid        NOT NULL,
  service_id  uuid        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_services_pkey PRIMARY KEY (tenant_id, provider_id, service_id),
  CONSTRAINT provider_services_provider_fk FOREIGN KEY (tenant_id, brand_id, provider_id)
    REFERENCES booking.providers (tenant_id, brand_id, id) ON DELETE CASCADE,
  CONSTRAINT provider_services_service_fk FOREIGN KEY (tenant_id, brand_id, service_id)
    REFERENCES booking.services (tenant_id, brand_id, id) ON DELETE CASCADE
);
-- The provider side is covered by the primary key; the service side needs its own index.
CREATE INDEX provider_services_service_idx ON booking.provider_services (tenant_id, brand_id, service_id);
CREATE INDEX provider_services_provider_brand_idx ON booking.provider_services (tenant_id, brand_id, provider_id);

CREATE TABLE booking.areas (
  id             uuid        PRIMARY KEY,
  tenant_id      uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id       uuid        NOT NULL,
  name           text        NOT NULL,
  -- One-way travel time to reach the area, blocked before and after every session there
  -- (ADR 0032 §3: a per-area buffer, not a zone-to-zone matrix, in v1).
  travel_minutes bigint      NOT NULL,
  active         boolean     NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT areas_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT areas_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT areas_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT areas_travel_range CHECK (travel_minutes BETWEEN 0 AND 240 AND travel_minutes % 5 = 0)
);
CREATE UNIQUE INDEX areas_brand_name_key ON booking.areas (tenant_id, brand_id, lower(name));

-- ---- Schedules --------------------------------------------------------------------------

CREATE TABLE booking.weekly_hours (
  id           uuid        PRIMARY KEY,
  tenant_id    uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id     uuid        NOT NULL,
  provider_id  uuid        NOT NULL,
  -- ISO weekday: 1 = Monday … 7 = Sunday, in the brand's local time (Asia/Bangkok).
  weekday      bigint      NOT NULL,
  -- Minutes after local midnight; end 1440 means midnight at the end of the day.
  start_minute bigint      NOT NULL,
  end_minute   bigint      NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_hours_provider_fk FOREIGN KEY (tenant_id, brand_id, provider_id)
    REFERENCES booking.providers (tenant_id, brand_id, id) ON DELETE CASCADE,
  CONSTRAINT weekly_hours_weekday_range CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT weekly_hours_minutes_range
    CHECK (start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute),
  CONSTRAINT weekly_hours_minutes_step CHECK (start_minute % 5 = 0 AND end_minute % 5 = 0),
  -- Windows of one provider on one weekday never overlap (they may touch).
  CONSTRAINT weekly_hours_no_overlap EXCLUDE USING gist (
    tenant_id WITH =,
    provider_id WITH =,
    weekday WITH =,
    int8range(start_minute, end_minute) WITH &&
  )
);
CREATE INDEX weekly_hours_provider_idx ON booking.weekly_hours (tenant_id, brand_id, provider_id);

CREATE TABLE booking.time_off (
  id          uuid        PRIMARY KEY,
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id    uuid        NOT NULL,
  provider_id uuid        NOT NULL,
  period      tstzrange   NOT NULL,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT time_off_provider_fk FOREIGN KEY (tenant_id, brand_id, provider_id)
    REFERENCES booking.providers (tenant_id, brand_id, id) ON DELETE CASCADE,
  -- Finite, non-empty, half-open [start, end): the shape every range in this schema has.
  CONSTRAINT time_off_period_shape CHECK (
    NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)
    AND lower_inc(period) AND NOT upper_inc(period)
  ),
  CONSTRAINT time_off_period_length CHECK (upper(period) - lower(period) <= interval '366 days'),
  CONSTRAINT time_off_note_length CHECK (char_length(note) BETWEEN 1 AND 200)
);
CREATE INDEX time_off_provider_idx ON booking.time_off (tenant_id, brand_id, provider_id);
-- "Which absences overlap these days" for the availability calculator.
CREATE INDEX time_off_period_idx ON booking.time_off USING gist (tenant_id, provider_id, period);

-- ---- Customers (personal data) ----------------------------------------------------------

CREATE TABLE booking.customers (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  -- Which data key sealed personal_data (rotation keeps old keys until rows are re-sealed).
  key_id            text        NOT NULL,
  -- AES-256-GCM: 12-byte nonce ‖ ciphertext ‖ 16-byte tag, of the JSON {name, phone, lineId,
  -- address}; the additional data binds it to this tenant, brand and customer id.
  personal_data     bytea       NOT NULL,
  -- HMAC-SHA256 of the normalised phone / LINE id under the lookup key: equality search
  -- without storing either in plain text.
  phone_lookup      bytea,
  line_id_lookup    bytea,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT customers_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT customers_key_id_format CHECK (key_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  CONSTRAINT customers_personal_data_size CHECK (octet_length(personal_data) BETWEEN 29 AND 16384),
  CONSTRAINT customers_phone_lookup_size CHECK (octet_length(phone_lookup) = 32),
  CONSTRAINT customers_line_id_lookup_size CHECK (octet_length(line_id_lookup) = 32),
  CONSTRAINT customers_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT customers_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE booking.customers IS
  'Booking customers. PII (name, phone, LINE id, home address) only inside personal_data, encrypted by the API (ADR 0032 §5).';
CREATE INDEX customers_phone_lookup_idx ON booking.customers (tenant_id, brand_id, phone_lookup)
  WHERE phone_lookup IS NOT NULL;
CREATE INDEX customers_line_id_lookup_idx ON booking.customers (tenant_id, brand_id, line_id_lookup)
  WHERE line_id_lookup IS NOT NULL;

-- ---- Bookings ---------------------------------------------------------------------------

CREATE TABLE booking.bookings (
  id                  uuid        PRIMARY KEY,
  tenant_id           uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id            uuid        NOT NULL,
  service_id          uuid        NOT NULL,
  provider_id         uuid        NOT NULL,
  area_id             uuid        NOT NULL,
  customer_id         uuid,
  -- The session itself.
  starts_at           timestamptz NOT NULL,
  ends_at             timestamptz NOT NULL,
  -- The provider's time it takes: travel there, the session, the buffer, travel back.
  blocked             tstzrange   NOT NULL,
  status              text        NOT NULL DEFAULT 'requested',
  channel             text        NOT NULL,
  notes               text,
  -- The service's price when booked (a later price change does not rewrite a booking).
  price_minor         bigint      NOT NULL,
  currency            text        NOT NULL,
  cancellation_reason text,
  cancelled_at        timestamptz,
  late_cancellation   boolean,
  created_by_type     text        NOT NULL,
  created_by_id       text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT bookings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bookings_service_fk FOREIGN KEY (tenant_id, brand_id, service_id)
    REFERENCES booking.services (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT bookings_provider_fk FOREIGN KEY (tenant_id, brand_id, provider_id)
    REFERENCES booking.providers (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT bookings_area_fk FOREIGN KEY (tenant_id, brand_id, area_id)
    REFERENCES booking.areas (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT bookings_customer_fk FOREIGN KEY (tenant_id, brand_id, customer_id)
    REFERENCES booking.customers (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT bookings_session_ordered CHECK (ends_at > starts_at),
  CONSTRAINT bookings_blocked_shape CHECK (
    NOT isempty(blocked) AND NOT lower_inf(blocked) AND NOT upper_inf(blocked)
    AND lower_inc(blocked) AND NOT upper_inc(blocked)
  ),
  CONSTRAINT bookings_blocked_covers_session
    CHECK (lower(blocked) <= starts_at AND upper(blocked) >= ends_at),
  CONSTRAINT bookings_status_valid
    CHECK (status IN ('requested', 'confirmed', 'completed', 'cancelled', 'no_show')),
  CONSTRAINT bookings_channel_valid CHECK (channel IN ('console', 'chat', 'line', 'web')),
  CONSTRAINT bookings_notes_length CHECK (char_length(notes) BETWEEN 1 AND 2000),
  CONSTRAINT bookings_price_non_negative CHECK (price_minor >= 0),
  CONSTRAINT bookings_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT bookings_cancellation_reason_valid CHECK (cancellation_reason IN (
    'customer_request', 'customer_unreachable', 'provider_unavailable',
    'emergency', 'duplicate', 'other'
  )),
  -- A cancelled booking always says why, when and whether it was late; no other booking does.
  CONSTRAINT bookings_cancellation_consistent CHECK (
    (status = 'cancelled') = (cancellation_reason IS NOT NULL)
    AND (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (status = 'cancelled') = (late_cancellation IS NOT NULL)
  ),
  -- A provider is sent to a home only for a known customer (ACTION_PLAN §3.3): a request may
  -- arrive without one (e.g. from chat), but confirming needs it.
  CONSTRAINT bookings_customer_before_confirmation
    CHECK (status IN ('requested', 'cancelled') OR customer_id IS NOT NULL),
  CONSTRAINT bookings_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT bookings_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200),
  -- No double booking (ADR 0032 §4): while a booking is not cancelled, no other booking of the
  -- same provider may overlap its blocked time. Enforced here, not only in code, so concurrent
  -- requests cannot both win; the losing insert fails with 23P01 (exclusion_violation).
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    tenant_id WITH =,
    provider_id WITH =,
    blocked WITH &&
  ) WHERE (status <> 'cancelled')
);
COMMENT ON TABLE booking.bookings IS
  'Sessions. customer_id references encrypted customer data; notes are capped and must not hold health data.';

-- The day/week list (keyset on starts_at, id) and the composite foreign keys.
CREATE INDEX bookings_brand_starts_idx ON booking.bookings (tenant_id, brand_id, starts_at, id);
CREATE INDEX bookings_provider_idx ON booking.bookings (tenant_id, brand_id, provider_id, starts_at);
CREATE INDEX bookings_service_idx ON booking.bookings (tenant_id, brand_id, service_id);
CREATE INDEX bookings_area_idx ON booking.bookings (tenant_id, brand_id, area_id);
CREATE INDEX bookings_customer_idx ON booking.bookings (tenant_id, brand_id, customer_id)
  WHERE customer_id IS NOT NULL;
-- The reminder scan: confirmed sessions starting soon, across tenants.
CREATE INDEX bookings_confirmed_starts_idx ON booking.bookings (starts_at) WHERE status = 'confirmed';

CREATE TABLE booking.reminders (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  booking_id        uuid        NOT NULL,
  kind              text        NOT NULL,
  -- The session start the reminder is for: a rescheduled booking gets fresh reminders.
  session_starts_at timestamptz NOT NULL,
  due_at            timestamptz NOT NULL,
  recorded_at       timestamptz NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reminders_booking_fk FOREIGN KEY (tenant_id, booking_id)
    REFERENCES booking.bookings (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT reminders_kind_valid CHECK (kind IN ('24h', '2h')),
  CONSTRAINT reminders_due_before_session CHECK (due_at < session_starts_at),
  -- Recorded once: the scheduler may see the same booking twice, the second insert is a no-op.
  CONSTRAINT reminders_once_key UNIQUE (tenant_id, booking_id, kind, session_starts_at)
);

-- A reminder is a record of what was due: written once, never changed.
CREATE TRIGGER reminders_append_only BEFORE UPDATE ON booking.reminders
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TRIGGER settings_set_updated_at BEFORE UPDATE ON booking.settings
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER services_set_updated_at BEFORE UPDATE ON booking.services
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER providers_set_updated_at BEFORE UPDATE ON booking.providers
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER provider_services_set_updated_at BEFORE UPDATE ON booking.provider_services
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER areas_set_updated_at BEFORE UPDATE ON booking.areas
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER weekly_hours_set_updated_at BEFORE UPDATE ON booking.weekly_hours
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER time_off_set_updated_at BEFORE UPDATE ON booking.time_off
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER customers_set_updated_at BEFORE UPDATE ON booking.customers
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER bookings_set_updated_at BEFORE UPDATE ON booking.bookings
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- Row-level security -----------------------------------------------------------------

ALTER TABLE booking.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.settings FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.services FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.providers FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.provider_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.provider_services FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.areas FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.weekly_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.weekly_hours FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.time_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.time_off FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.customers FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.bookings FORCE ROW LEVEL SECURITY;
ALTER TABLE booking.reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking.reminders FORCE ROW LEVEL SECURITY;

CREATE POLICY settings_tenant_isolation ON booking.settings FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY services_tenant_isolation ON booking.services FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY providers_tenant_isolation ON booking.providers FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY provider_services_tenant_isolation ON booking.provider_services FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY areas_tenant_isolation ON booking.areas FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY weekly_hours_tenant_isolation ON booking.weekly_hours FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY time_off_tenant_isolation ON booking.time_off FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY customers_tenant_isolation ON booking.customers FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY bookings_tenant_isolation ON booking.bookings FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY reminders_tenant_isolation ON booking.reminders FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

-- Least privilege: catalogue rows, customers and bookings are never deleted by the application
-- (deactivate or cancel instead; erasure of customer data is a separate, audited path).
GRANT SELECT, INSERT, UPDATE ON booking.settings, booking.services, booking.providers,
  booking.areas, booking.customers, booking.bookings TO agency_app;
GRANT SELECT, INSERT, DELETE ON booking.provider_services TO agency_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON booking.weekly_hours, booking.time_off TO agency_app;
GRANT SELECT, INSERT ON booking.reminders TO agency_app;

-- The worker's system role finds confirmed sessions starting soon across tenants, like it finds
-- due analytics connections: these four columns of confirmed bookings only. Recording the
-- reminder then runs in the tenant's own scope as agency_app.
GRANT USAGE ON SCHEMA booking TO agency_outbox_relay;
GRANT SELECT (tenant_id, id, status, starts_at) ON booking.bookings TO agency_outbox_relay;
CREATE POLICY bookings_reminder_scan ON booking.bookings
  FOR SELECT TO agency_outbox_relay
  USING (status = 'confirmed');
