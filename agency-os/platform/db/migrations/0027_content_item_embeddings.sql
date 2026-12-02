-- Learning content creator, Level 1 (ADR 0041 §2, ADR 0043), owned by modules/content:
--   item_embeddings  one row per published content item: the voyage-4 vector (1024-d, unit
--                    length) of its title, hook and body with personal identifiers redacted,
--                    or why embedding failed. Growth retrieves the brand's winning examples
--                    by it before the chat writes.
-- The row goes with its item (ON DELETE CASCADE): retention is the item's own.
--
-- The worker's scheduler role may also read which tenants have published items (tenant id and
-- status only), to back-fill embeddings for items published before this migration or while no
-- embedding key was configured. The work itself runs in each tenant's scope as agency_app.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE content.item_embeddings (
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  item_id         uuid        NOT NULL,
  -- sha256 of the exact text sent to the provider: the version a vector belongs to.
  source_sha256   text        NOT NULL,
  status          text        NOT NULL,
  embedding       extensions.vector(1024),
  embedding_model text,
  embedded_at     timestamptz,
  failure_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT item_embeddings_pkey PRIMARY KEY (tenant_id, item_id),
  CONSTRAINT item_embeddings_item_fk FOREIGN KEY (tenant_id, item_id)
    REFERENCES content.items (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT item_embeddings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT item_embeddings_source_sha256_hex CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT item_embeddings_status_valid CHECK (status IN ('embedded', 'failed')),
  CONSTRAINT item_embeddings_embedding_model_length
    CHECK (char_length(embedding_model) BETWEEN 1 AND 100),
  CONSTRAINT item_embeddings_failure_reason_length
    CHECK (char_length(failure_reason) BETWEEN 1 AND 500),
  -- Embedded exactly when a vector, model and time are stored; failed exactly when a reason is.
  CONSTRAINT item_embeddings_embedded_consistent CHECK (
    (status = 'embedded') = (embedding IS NOT NULL)
    AND (embedding IS NULL) = (embedding_model IS NULL)
    AND (embedding IS NULL) = (embedded_at IS NULL)
  ),
  CONSTRAINT item_embeddings_failed_consistent
    CHECK ((status = 'failed') = (failure_reason IS NOT NULL))
);

COMMENT ON TABLE content.item_embeddings IS
  'Vectors of published content items (title, hook, body with personal identifiers redacted), for retrieving winning examples; deleted with the item.';

-- Per-brand filtering and the brand foreign key.
CREATE INDEX item_embeddings_brand_idx
  ON content.item_embeddings (tenant_id, brand_id, status);
-- Approximate nearest-neighbour search, filtered by brand with iterative scans (pgvector ≥ 0.8).
-- Vectors are unit-normalised (ADR 0023), so cosine distance ranks like inner product.
CREATE INDEX item_embeddings_embedding_hnsw_idx
  ON content.item_embeddings USING hnsw (embedding extensions.vector_cosine_ops);

CREATE TRIGGER item_embeddings_set_updated_at BEFORE UPDATE ON content.item_embeddings
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.item_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.item_embeddings FORCE ROW LEVEL SECURITY;

CREATE POLICY item_embeddings_tenant_isolation ON content.item_embeddings
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: a vector is replaced in place when its item's text changes, and goes with the item.
GRANT SELECT, INSERT, UPDATE ON content.item_embeddings TO agency_app;

-- The scheduler finds tenants with published items: two columns, published rows only.
GRANT USAGE ON SCHEMA content TO agency_outbox_relay;
GRANT SELECT (tenant_id, status) ON content.items TO agency_outbox_relay;
CREATE POLICY items_scheduler_read ON content.items
  FOR SELECT TO agency_outbox_relay
  USING (status = 'published');
