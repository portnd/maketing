-- Media library (ADR 0053), owned by modules/content.
--   media_assets   one stored file of a brand. The bytes live in the media store; this row says
--                  what they are. Type, size and dimensions are read from the bytes.
--   item_media     the ordered files of a content item. They change only while the item's words
--                  may change, so an approval covers the exact files that go out.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE content.media_assets (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  kind            text        NOT NULL,
  mime_type       text        NOT NULL,
  byte_size       bigint      NOT NULL,
  sha256          text        NOT NULL,
  width           bigint      NOT NULL,
  height          bigint      NOT NULL,
  duration_ms     bigint,
  source          text        NOT NULL,
  origin          text        NOT NULL,
  alt_text        text,
  rights_note     text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- Target of item_media's foreign key: keeps a file inside its own brand.
  CONSTRAINT media_assets_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  -- The same bytes are stored once per brand.
  CONSTRAINT media_assets_brand_sha256_key UNIQUE (tenant_id, brand_id, sha256),
  CONSTRAINT media_assets_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT media_assets_type_fits_kind CHECK (
    (kind, mime_type) IN (
      ('image', 'image/jpeg'), ('image', 'image/png'),
      ('video', 'video/mp4'), ('video', 'video/quicktime')
    )
  ),
  -- Limits per kind (modules/content MAX_MEDIA_BYTES).
  CONSTRAINT media_assets_byte_size_valid CHECK (
    byte_size BETWEEN 1 AND CASE kind WHEN 'image' THEN 8388608 ELSE 209715200 END
  ),
  CONSTRAINT media_assets_sha256_valid CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT media_assets_dimensions_valid
    CHECK (width BETWEEN 1 AND 20000 AND height BETWEEN 1 AND 20000),
  CONSTRAINT media_assets_duration_fits_kind CHECK (
    (kind = 'image' AND duration_ms IS NULL)
    OR (kind = 'video' AND duration_ms IS NOT NULL AND duration_ms BETWEEN 1 AND 3600000)
  ),
  CONSTRAINT media_assets_source_valid CHECK (source IN ('upload', 'canva')),
  CONSTRAINT media_assets_origin_valid CHECK (origin IN ('real', 'design', 'ai_generated')),
  CONSTRAINT media_assets_alt_text_length CHECK (char_length(alt_text) BETWEEN 1 AND 1000),
  CONSTRAINT media_assets_rights_note_length CHECK (char_length(rights_note) BETWEEN 1 AND 500),
  CONSTRAINT media_assets_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT media_assets_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.media_assets IS
  'Stored image and video files per brand (ADR 0053). May show people: the bytes are private.';
COMMENT ON COLUMN content.media_assets.origin IS
  'real: photographed or filmed; design: layout or graphics; ai_generated: labelled when posted (D16).';
COMMENT ON COLUMN content.media_assets.rights_note IS
  'Who allowed the use (may name people); never copied into audit metadata.';

ALTER TABLE content.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.media_assets FORCE ROW LEVEL SECURITY;

CREATE POLICY media_assets_tenant_isolation ON content.media_assets
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- The bytes of a row never change; only its description does.
GRANT SELECT, INSERT ON content.media_assets TO agency_app;
GRANT UPDATE (alt_text, rights_note, origin) ON content.media_assets TO agency_app;

-- Target of item_media's foreign key to the item, brand included. The table holds a few hundred
-- rows, so the index builds in milliseconds inside this transaction.
ALTER TABLE content.items
  -- squawk-ignore disallowed-unique-constraint
  ADD CONSTRAINT items_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id);

CREATE TABLE content.item_media (
  tenant_id  uuid        NOT NULL,
  brand_id   uuid        NOT NULL,
  item_id    uuid        NOT NULL,
  position   bigint      NOT NULL,
  asset_id   uuid        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT item_media_pkey PRIMARY KEY (tenant_id, item_id, position),
  CONSTRAINT item_media_asset_once UNIQUE (tenant_id, item_id, asset_id),
  CONSTRAINT item_media_position_valid CHECK (position BETWEEN 1 AND 10),
  CONSTRAINT item_media_item_fk FOREIGN KEY (tenant_id, brand_id, item_id)
    REFERENCES content.items (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT item_media_asset_fk FOREIGN KEY (tenant_id, brand_id, asset_id)
    REFERENCES content.media_assets (tenant_id, brand_id, id) ON DELETE RESTRICT
);

COMMENT ON TABLE content.item_media IS
  'The ordered files of a content item, replaced as a set while the item is being written.';

CREATE INDEX item_media_asset_idx ON content.item_media (tenant_id, brand_id, asset_id);

ALTER TABLE content.item_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.item_media FORCE ROW LEVEL SECURITY;

CREATE POLICY item_media_tenant_isolation ON content.item_media
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, DELETE ON content.item_media TO agency_app;
