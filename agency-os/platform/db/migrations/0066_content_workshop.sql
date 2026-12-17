-- The brands' workshops (ADR 0059), owned by modules/content.
--   workshop_files   one file of the folder that travels with every order for a piece: the brand's
--                    standard, finished pictures, songs, drawings and approved pieces. The bytes
--                    live in the media store under the row's id.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE content.workshop_files (
  id            uuid        PRIMARY KEY,
  tenant_id     uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id      uuid        NOT NULL,
  path          text        NOT NULL,
  byte_size     bigint      NOT NULL,
  sha256        text        NOT NULL,
  saved_by_type text        NOT NULL,
  saved_by_id   text        NOT NULL,
  saved_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workshop_files_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- One file per place. Serves the list of a brand as well.
  CONSTRAINT workshop_files_path_key UNIQUE (tenant_id, brand_id, path),
  -- Plain relative paths outside the house's own folders (modules/content checkWorkshopPath).
  CONSTRAINT workshop_files_path_valid CHECK (
    char_length(path) <= 100
    AND path ~ '^([A-Za-z0-9][A-Za-z0-9._-]*/){0,5}[A-Za-z0-9][A-Za-z0-9._-]*$'
    AND path !~* '^(engine|guide)(/|$)'
  ),
  CONSTRAINT workshop_files_byte_size_valid CHECK (byte_size BETWEEN 1 AND 52428800),
  CONSTRAINT workshop_files_sha256_valid CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT workshop_files_saved_by_type_valid
    CHECK (saved_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT workshop_files_saved_by_id_length CHECK (char_length(saved_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.workshop_files IS
  'The files a brand''s workers start from (ADR 0059). May show people: the bytes are private.';

ALTER TABLE content.workshop_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.workshop_files FORCE ROW LEVEL SECURITY;

CREATE POLICY workshop_files_tenant_isolation ON content.workshop_files
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- A changed file is a new row; the audit log keeps who changed what.
GRANT SELECT, INSERT, DELETE ON content.workshop_files TO agency_app;
