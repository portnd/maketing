-- Posting approved items to Facebook and Instagram (ADR 0053 §4), owned by modules/content.
--   channel_accounts   a brand's Facebook Page or Instagram account and its token in the vault.
--                      Nothing is posted until a person turns auto-posting on for the account.
--   publications       one row per item and planned time: what was posted and how it went. At most
--                      one row of an item is open, and `sending` is committed before Meta is
--                      asked to publish, so nothing is ever posted twice.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE content.channel_accounts (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  channel         text        NOT NULL,
  external_id     text        NOT NULL,
  display_name    text        NOT NULL,
  credential_id   uuid        NOT NULL,
  status          text        NOT NULL DEFAULT 'active',
  last_error      text,
  -- When a person turned auto-posting on; null is off. Posts planned before it are left alone.
  auto_post_since timestamptz,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- Target of publications' foreign key: an item is posted to its own brand's account only.
  CONSTRAINT channel_accounts_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT channel_accounts_brand_channel_key UNIQUE (tenant_id, brand_id, channel),
  CONSTRAINT channel_accounts_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT channel_accounts_credential_fk FOREIGN KEY (tenant_id, credential_id)
    REFERENCES vault.credentials (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT channel_accounts_channel_valid CHECK (channel IN ('facebook', 'instagram')),
  CONSTRAINT channel_accounts_external_id_format CHECK (external_id ~ '^[0-9]{1,40}$'),
  CONSTRAINT channel_accounts_display_name_length
    CHECK (char_length(display_name) BETWEEN 1 AND 200),
  CONSTRAINT channel_accounts_status_valid CHECK (status IN ('active', 'needs_attention')),
  CONSTRAINT channel_accounts_error_matches_status CHECK (
    (status = 'needs_attention') = (last_error IS NOT NULL)
  ),
  CONSTRAINT channel_accounts_last_error_format CHECK (last_error ~ '^[a-z][a-z0-9_]{0,59}$'),
  CONSTRAINT channel_accounts_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT channel_accounts_created_by_id_length
    CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.channel_accounts IS
  'A brand''s Facebook Page or Instagram account. The token is in vault.credentials (ADR 0053).';

CREATE INDEX channel_accounts_credential_idx
  ON content.channel_accounts (tenant_id, credential_id);

CREATE TRIGGER channel_accounts_set_updated_at BEFORE UPDATE ON content.channel_accounts
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.channel_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.channel_accounts FORCE ROW LEVEL SECURITY;

CREATE POLICY channel_accounts_tenant_isolation ON content.channel_accounts
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON content.channel_accounts TO agency_app;

-- The worker's schedule finds the tenants that post automatically: the tenant id and the switch.
GRANT SELECT (tenant_id, auto_post_since) ON content.channel_accounts TO agency_outbox_relay;
CREATE POLICY channel_accounts_scheduler_read ON content.channel_accounts
  FOR SELECT TO agency_outbox_relay
  USING (auto_post_since IS NOT NULL);

CREATE TABLE content.publications (
  id           uuid        PRIMARY KEY,
  tenant_id    uuid        NOT NULL,
  brand_id     uuid        NOT NULL,
  item_id      uuid        NOT NULL,
  account_id   uuid        NOT NULL,
  planned_at   timestamptz NOT NULL,
  status       text        NOT NULL DEFAULT 'preparing',
  -- Uploads Meta already holds, so a video still being processed is not sent again.
  prepared     jsonb,
  attempts     bigint      NOT NULL DEFAULT 0,
  -- Not before this time again after a failure that published nothing.
  retry_at     timestamptz,
  sent_at      timestamptz,
  external_id  text,
  live_url     text,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- A planned time is tried once; posting again needs a new time from a person.
  CONSTRAINT publications_item_time_key UNIQUE (tenant_id, item_id, planned_at),
  CONSTRAINT publications_item_fk FOREIGN KEY (tenant_id, brand_id, item_id)
    REFERENCES content.items (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT publications_account_fk FOREIGN KEY (tenant_id, brand_id, account_id)
    REFERENCES content.channel_accounts (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT publications_status_valid CHECK (
    status IN ('preparing', 'sending', 'published', 'failed', 'needs_check', 'cancelled')
  ),
  CONSTRAINT publications_prepared_is_object CHECK (jsonb_typeof(prepared) = 'object'),
  CONSTRAINT publications_attempts_valid CHECK (attempts BETWEEN 0 AND 1000),
  CONSTRAINT publications_sent_when_sending
    CHECK (status NOT IN ('sending', 'needs_check') OR sent_at IS NOT NULL),
  CONSTRAINT publications_live_url_when_published
    CHECK (status <> 'published' OR live_url IS NOT NULL),
  CONSTRAINT publications_live_url_valid
    CHECK (live_url ~ '^https://' AND char_length(live_url) <= 2048),
  CONSTRAINT publications_external_id_length CHECK (char_length(external_id) BETWEEN 1 AND 200),
  CONSTRAINT publications_error_format CHECK (error ~ '^[a-z][a-z0-9_]{0,59}$'),
  CONSTRAINT publications_error_when_stopped
    CHECK (status NOT IN ('failed', 'needs_check') OR error IS NOT NULL)
);

COMMENT ON TABLE content.publications IS
  'What was posted for an item at a planned time. Errors are codes, never a platform''s words.';

-- Never two posts of one item in flight, nor a new one while a person must look at the last.
CREATE UNIQUE INDEX publications_one_open_per_item
  ON content.publications (tenant_id, item_id)
  WHERE status IN ('preparing', 'sending', 'needs_check');
CREATE INDEX publications_account_idx
  ON content.publications (tenant_id, brand_id, account_id);
CREATE INDEX publications_item_idx
  ON content.publications (tenant_id, brand_id, item_id, planned_at DESC);

CREATE TRIGGER publications_set_updated_at BEFORE UPDATE ON content.publications
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.publications FORCE ROW LEVEL SECURITY;

CREATE POLICY publications_tenant_isolation ON content.publications
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT ON content.publications TO agency_app;
GRANT UPDATE (status, prepared, attempts, retry_at, sent_at, external_id, live_url, error, updated_at)
  ON content.publications TO agency_app;
