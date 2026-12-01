-- Brand Brain v1 storage (ADR 0004, ADR 0023), owned by modules/brand-brain:
--   brands           one per client brand; a tenant may run several brands
--   documents        ingested source material (service docs, website pages, FAQs, testimonials)
--   document_chunks  retrieval units with their voyage-4 embedding (1024-d, HNSW, cosine)
--   profiles         versioned, human-approved structured BrandProfile
--
-- Composite foreign keys carry tenant_id, so a row can never reference another tenant's
-- brand or document even if an application bug passes the wrong id.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Extensions live in their own schema so application schemas only contain our objects.
CREATE SCHEMA extensions;
COMMENT ON SCHEMA extensions IS 'PostgreSQL extensions (pgvector).';
REVOKE ALL ON SCHEMA extensions FROM PUBLIC;
GRANT USAGE ON SCHEMA extensions TO agency_app;
CREATE EXTENSION vector WITH SCHEMA extensions;

CREATE SCHEMA brand_brain;
COMMENT ON SCHEMA brand_brain IS 'Brand Brain: brands, source documents, retrieval chunks, brand profiles.';
REVOKE ALL ON SCHEMA brand_brain FROM PUBLIC;
GRANT USAGE ON SCHEMA brand_brain TO agency_app;

CREATE TABLE brand_brain.brands (
  id         uuid        PRIMARY KEY,
  tenant_id  uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  name       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brands_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  -- Target of the composite foreign keys below.
  CONSTRAINT brands_tenant_id_id_key UNIQUE (tenant_id, id)
);
-- Brand names are unique per tenant, ignoring case.
CREATE UNIQUE INDEX brands_tenant_name_key ON brand_brain.brands (tenant_id, lower(name));

CREATE TABLE brand_brain.documents (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  kind            text        NOT NULL,
  title           text        NOT NULL,
  source_uri      text,
  content_sha256  text        NOT NULL,
  char_count      bigint      NOT NULL,
  chunk_count     bigint      NOT NULL,
  status          text        NOT NULL DEFAULT 'pending',
  embedding_model text,
  embedded_at     timestamptz,
  failure_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- The same content is ingested once per brand (idempotent ingestion).
  CONSTRAINT documents_content_key UNIQUE (tenant_id, brand_id, content_sha256),
  -- Target of the chunks' composite foreign key.
  CONSTRAINT documents_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT documents_kind_valid CHECK (
    kind IN ('service_doc', 'website', 'faq', 'testimonial', 'policy', 'note')
  ),
  CONSTRAINT documents_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
  CONSTRAINT documents_source_uri_https CHECK (
    source_uri IS NULL OR (char_length(source_uri) <= 2048 AND source_uri ~ '^https://')
  ),
  CONSTRAINT documents_content_sha256_hex CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT documents_char_count_positive CHECK (char_count > 0),
  CONSTRAINT documents_chunk_count_positive CHECK (chunk_count > 0),
  CONSTRAINT documents_status_valid CHECK (status IN ('pending', 'embedded', 'failed')),
  CONSTRAINT documents_embedding_model_length CHECK (char_length(embedding_model) BETWEEN 1 AND 100),
  CONSTRAINT documents_failure_reason_length CHECK (char_length(failure_reason) BETWEEN 1 AND 500),
  -- Embedded exactly when a model and time are recorded; failed exactly when a reason is.
  CONSTRAINT documents_embedded_consistent CHECK (
    (status = 'embedded') = (embedding_model IS NOT NULL AND embedded_at IS NOT NULL)
    AND (embedding_model IS NULL) = (embedded_at IS NULL)
  ),
  CONSTRAINT documents_failed_consistent CHECK ((status = 'failed') = (failure_reason IS NOT NULL))
);

CREATE TABLE brand_brain.document_chunks (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  document_id     uuid        NOT NULL,
  ordinal         bigint      NOT NULL,
  content         text        NOT NULL,
  embedding       extensions.vector(1024),
  embedding_model text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- Ties the chunk to a document of the same tenant AND brand.
  CONSTRAINT document_chunks_document_fk FOREIGN KEY (tenant_id, brand_id, document_id)
    REFERENCES brand_brain.documents (tenant_id, brand_id, id) ON DELETE CASCADE,
  CONSTRAINT document_chunks_ordinal_key UNIQUE (tenant_id, document_id, ordinal),
  CONSTRAINT document_chunks_ordinal_non_negative CHECK (ordinal >= 0),
  CONSTRAINT document_chunks_content_length CHECK (char_length(content) BETWEEN 1 AND 4000),
  CONSTRAINT document_chunks_embedding_model_length CHECK (char_length(embedding_model) BETWEEN 1 AND 100),
  CONSTRAINT document_chunks_embedding_consistent CHECK ((embedding IS NULL) = (embedding_model IS NULL))
);
-- Covers the composite foreign key and per-brand filtering.
CREATE INDEX document_chunks_brand_document_idx
  ON brand_brain.document_chunks (tenant_id, brand_id, document_id);
-- Approximate nearest-neighbour search. Vectors are unit-normalised (ADR 0023), so cosine
-- distance ranks identically to inner product.
CREATE INDEX document_chunks_embedding_hnsw_idx
  ON brand_brain.document_chunks USING hnsw (embedding extensions.vector_cosine_ops);

CREATE TABLE brand_brain.profiles (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  version         bigint      NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  profile         jsonb       NOT NULL,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  approved_by     uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  approved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT profiles_version_key UNIQUE (tenant_id, brand_id, version),
  CONSTRAINT profiles_version_positive CHECK (version >= 1),
  CONSTRAINT profiles_status_valid CHECK (status IN ('draft', 'approved', 'superseded')),
  CONSTRAINT profiles_profile_object CHECK (jsonb_typeof(profile) = 'object'),
  CONSTRAINT profiles_profile_size CHECK (pg_column_size(profile) <= 65536),
  CONSTRAINT profiles_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT profiles_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200),
  -- Approved and superseded versions were approved by a human; drafts were not.
  CONSTRAINT profiles_approval_consistent CHECK (
    (status = 'draft') = (approved_by IS NULL)
    AND (approved_by IS NULL) = (approved_at IS NULL)
  )
);
-- At most one approved profile per brand: the one every agent reads.
CREATE UNIQUE INDEX profiles_one_approved_per_brand
  ON brand_brain.profiles (tenant_id, brand_id) WHERE status = 'approved';
CREATE INDEX profiles_approved_by_idx ON brand_brain.profiles (approved_by)
  WHERE approved_by IS NOT NULL;

CREATE TRIGGER brands_set_updated_at BEFORE UPDATE ON brand_brain.brands
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER documents_set_updated_at BEFORE UPDATE ON brand_brain.documents
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER document_chunks_set_updated_at BEFORE UPDATE ON brand_brain.document_chunks
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON brand_brain.profiles
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE brand_brain.brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.brands FORCE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.documents FORCE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.document_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.profiles FORCE ROW LEVEL SECURITY;

CREATE POLICY brands_tenant_isolation ON brand_brain.brands
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY documents_tenant_isolation ON brand_brain.documents
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY document_chunks_tenant_isolation ON brand_brain.document_chunks
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY profiles_tenant_isolation ON brand_brain.profiles
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE yet: removal (PDPA erasure, retention) gets its own audited use case.
GRANT SELECT, INSERT, UPDATE ON
  brand_brain.brands, brand_brain.documents, brand_brain.document_chunks, brand_brain.profiles
  TO agency_app;
