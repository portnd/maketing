-- Promotions (ADR 0058): the offers a brand runs, kept by the client and the team. A switch says
-- whether the shop still runs it; the first and last day place it on the calendar. Nothing is
-- deleted: switching off keeps the record. New table, so its index is built here in the creating
-- transaction (nothing to lock yet), as in 0021 and 0031.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE brand_brain.promotions (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  name            text        NOT NULL,
  -- The offer in the shop's words: what the customer gets, prices and terms.
  offer           text        NOT NULL,
  starts_on       date        NOT NULL,
  ends_on         date,
  active          boolean     NOT NULL DEFAULT true,
  origin          text        NOT NULL,
  source_url      text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  CONSTRAINT promotions_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT promotions_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT promotions_offer_length CHECK (char_length(offer) BETWEEN 1 AND 1000),
  CONSTRAINT promotions_dates_ordered CHECK (ends_on >= starts_on),
  CONSTRAINT promotions_origin_valid CHECK (origin IN ('client', 'team', 'found')),
  CONSTRAINT promotions_source_url_https
    CHECK (source_url ~ '^https://[^[:space:]]+$' AND char_length(source_url) <= 2048),
  CONSTRAINT promotions_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT promotions_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200),
  CONSTRAINT promotions_updated_after_created CHECK (updated_at >= created_at)
);
COMMENT ON TABLE brand_brain.promotions IS
  'Offers a brand runs (ADR 0058): added and switched on/off by the client and the team, never deleted.';
COMMENT ON COLUMN brand_brain.promotions.active IS
  'The shop still runs it. Off keeps the record; the state (upcoming/running/ended) follows the dates.';
COMMENT ON COLUMN brand_brain.promotions.origin IS
  'client: added by the client; team: added by the agency; found: recorded from the brand''s own old posts.';

-- Serves the brand foreign key and the per-brand listing, newest first.
CREATE INDEX promotions_brand_starts_idx
  ON brand_brain.promotions (tenant_id, brand_id, starts_on DESC, id DESC);

ALTER TABLE brand_brain.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.promotions FORCE ROW LEVEL SECURITY;
CREATE POLICY promotions_tenant_isolation ON brand_brain.promotions FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: a promotion that ends is switched off, and its history stays.
GRANT SELECT, INSERT, UPDATE ON brand_brain.promotions TO agency_app;
