-- The production queue and the ideas people pick from (ADR 0058), owned by modules/content.
--   production_jobs   an order to think up ideas for a brand, or to make or fix one item: which
--                     worker has it now, what it did so far, and why one stopped.
--   idea_batches      one round of research: what worked before, what did not, what is unknown.
--   ideas             what a round proposes, per customer group; ordering one creates its item.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE content.production_jobs (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  -- Null on an order for ideas, which is for the whole brand.
  item_id           uuid,
  kind              text        NOT NULL,
  status            text        NOT NULL,
  -- How many times a worker has taken it; a lease that runs out gives it back to the queue.
  attempts          bigint      NOT NULL DEFAULT 0,
  -- What the worker said: where it is, or what it needs from a person.
  note              text,
  -- [{"at": iso time, "note": text}], oldest first: what the console shows while it works.
  steps             jsonb       NOT NULL DEFAULT '[]',
  -- What the piece is going to be, written before it is made: message, idea, look, material, facts.
  plan              jsonb,
  requested_by_type text        NOT NULL,
  requested_by_id   text        NOT NULL,
  requested_at      timestamptz NOT NULL,
  claimed_by_type   text,
  claimed_by_id     text,
  claimed_at        timestamptz,
  lease_expires_at  timestamptz,
  finished_at       timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_jobs_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT production_jobs_ref_unique UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT production_jobs_item_fk FOREIGN KEY (tenant_id, brand_id, item_id)
    REFERENCES content.items (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT production_jobs_kind_valid CHECK (kind IN ('ideas', 'make', 'fix')),
  CONSTRAINT production_jobs_item_fits_kind CHECK ((kind = 'ideas') = (item_id IS NULL)),
  CONSTRAINT production_jobs_steps_valid
    CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 40),
  -- Only a piece has a plan; an order for ideas has none.
  CONSTRAINT production_jobs_plan_valid CHECK (
    plan IS NULL
    OR (
      jsonb_typeof(plan) = 'object'
      AND jsonb_typeof(plan -> 'look') IS NOT DISTINCT FROM 'object'
      AND kind <> 'ideas'
    )
  ),
  CONSTRAINT production_jobs_status_valid
    CHECK (status IN ('queued', 'working', 'blocked', 'done', 'cancelled')),
  CONSTRAINT production_jobs_attempts_valid CHECK (attempts BETWEEN 0 AND 3),
  CONSTRAINT production_jobs_note_length CHECK (char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT production_jobs_requested_by_valid CHECK (
    requested_by_type IN ('user', 'agent', 'system')
    AND char_length(requested_by_id) BETWEEN 1 AND 200
  ),
  CONSTRAINT production_jobs_claim_complete CHECK (
    (claimed_by_type IS NULL) = (claimed_at IS NULL)
    AND (claimed_by_id IS NULL) = (claimed_at IS NULL)
    AND (attempts = 0) = (claimed_at IS NULL)
  ),
  CONSTRAINT production_jobs_claimed_by_valid CHECK (
    claimed_by_type IN ('user', 'agent', 'system')
    AND char_length(claimed_by_id) BETWEEN 1 AND 200
  ),
  -- Only a job someone works on has a lease, and only a closed one has an end.
  CONSTRAINT production_jobs_lease_while_working
    CHECK ((status = 'working') = (lease_expires_at IS NOT NULL)),
  CONSTRAINT production_jobs_finished_when_closed
    CHECK ((status IN ('blocked', 'done', 'cancelled')) = (finished_at IS NOT NULL)),
  CONSTRAINT production_jobs_blocked_says_why CHECK (status <> 'blocked' OR note IS NOT NULL)
);

COMMENT ON TABLE content.production_jobs IS
  'Orders for ideas, or to make or fix a content item, taken by one worker at a time (ADR 0058).';

-- One open order per item: pressing the button twice never makes a piece twice.
CREATE UNIQUE INDEX production_jobs_one_open_idx
  ON content.production_jobs (tenant_id, item_id) WHERE status IN ('queued', 'working');
CREATE UNIQUE INDEX production_jobs_one_open_ideas_idx
  ON content.production_jobs (tenant_id, brand_id)
  WHERE kind = 'ideas' AND status IN ('queued', 'working');
-- Taking the oldest order of a workspace.
CREATE INDEX production_jobs_queue_idx
  ON content.production_jobs (tenant_id, requested_at) WHERE status IN ('queued', 'working');
-- The newest order of an item, and of every item of a brand.
CREATE INDEX production_jobs_item_idx
  ON content.production_jobs (tenant_id, brand_id, item_id, id DESC);

ALTER TABLE content.production_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.production_jobs FORCE ROW LEVEL SECURITY;

CREATE POLICY production_jobs_tenant_isolation ON content.production_jobs
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON content.production_jobs TO agency_app;

CREATE TABLE content.idea_batches (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  job_id          uuid        NOT NULL,
  -- What the brand's own results say, and what could not be known for lack of data.
  worked          text[]      NOT NULL,
  not_worked      text[]      NOT NULL,
  gaps            text[]      NOT NULL,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL,
  CONSTRAINT idea_batches_ref_unique UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT idea_batches_job_unique UNIQUE (tenant_id, job_id),
  CONSTRAINT idea_batches_job_fk FOREIGN KEY (tenant_id, brand_id, job_id)
    REFERENCES content.production_jobs (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT idea_batches_learned_size CHECK (
    cardinality(worked) <= 8 AND cardinality(not_worked) <= 8 AND cardinality(gaps) <= 8
  ),
  CONSTRAINT idea_batches_learned_something
    CHECK (cardinality(worked) + cardinality(not_worked) + cardinality(gaps) >= 1),
  CONSTRAINT idea_batches_created_by_valid CHECK (
    created_by_type IN ('user', 'agent', 'system')
    AND char_length(created_by_id) BETWEEN 1 AND 200
  )
);

COMMENT ON TABLE content.idea_batches IS
  'One round of content research for a brand (ADR 0058); the newest one is what the console offers.';

CREATE TABLE content.ideas (
  id             uuid        PRIMARY KEY,
  tenant_id      uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id       uuid        NOT NULL,
  batch_id       uuid        NOT NULL,
  position       bigint      NOT NULL,
  customer_group text        NOT NULL,
  audience       text        NOT NULL,
  -- The confirmed insight persona of the group, when the brand has them (ADR 0035).
  persona_id     uuid,
  title          text        NOT NULL,
  hook           text        NOT NULL,
  hook_type      text,
  goal           text,
  reason         text        NOT NULL,
  brief          text        NOT NULL,
  sources        text[]      NOT NULL,
  -- Set when a person ordered it.
  item_id        uuid,
  ordered_at     timestamptz,
  CONSTRAINT ideas_batch_fk FOREIGN KEY (tenant_id, brand_id, batch_id)
    REFERENCES content.idea_batches (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT ideas_item_fk FOREIGN KEY (tenant_id, brand_id, item_id)
    REFERENCES content.items (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT ideas_position_unique UNIQUE (tenant_id, batch_id, position),
  CONSTRAINT ideas_position_valid CHECK (position BETWEEN 1 AND 48),
  CONSTRAINT ideas_group_length CHECK (char_length(customer_group) BETWEEN 1 AND 200),
  CONSTRAINT ideas_audience_valid CHECK (audience IN ('b2c', 'b2b')),
  CONSTRAINT ideas_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT ideas_hook_length CHECK (char_length(hook) BETWEEN 1 AND 300),
  CONSTRAINT ideas_reason_length CHECK (char_length(reason) BETWEEN 1 AND 500),
  CONSTRAINT ideas_brief_length CHECK (char_length(brief) BETWEEN 1 AND 1700),
  CONSTRAINT ideas_sources_valid CHECK (content.https_urls_valid(sources, 10)),
  CONSTRAINT ideas_order_complete CHECK ((item_id IS NULL) = (ordered_at IS NULL))
);

COMMENT ON TABLE content.ideas IS
  'Content ideas a person picks from; hook_type and goal are checked again by the item they become.';

CREATE INDEX ideas_item_idx ON content.ideas (tenant_id, brand_id, item_id) WHERE item_id IS NOT NULL;

ALTER TABLE content.idea_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.idea_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY idea_batches_tenant_isolation ON content.idea_batches
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
GRANT SELECT, INSERT ON content.idea_batches TO agency_app;

ALTER TABLE content.ideas ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.ideas FORCE ROW LEVEL SECURITY;
CREATE POLICY ideas_tenant_isolation ON content.ideas
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
-- An idea's words never change; only the order is added.
GRANT SELECT, INSERT, UPDATE (item_id, ordered_at) ON content.ideas TO agency_app;
