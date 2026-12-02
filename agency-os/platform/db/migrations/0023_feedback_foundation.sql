-- Feedback Loop, first cycle (ADR 0038, ACTION_PLAN §8.12), owned by modules/feedback.
--   questions               one question the agent (or a person) could not answer from Brand
--                           Brain, de-identified before it is stored (brand-brain's redaction).
--   gap_topics              a named gap in the brand's documents that grouped questions point at:
--                           open → drafting → in_review → resolved | dismissed.
--   gap_documents           a document drafted (by the chat) to close a topic. Submitting it opens
--                           a `feedback.gap_document` approval request (core.approval_requests);
--                           approving it adds it to Brand Brain in the same transaction.
--   gap_document_sources    the questions a draft answers (its citations).
-- Nothing enters Brand Brain from here without a person's approval.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA feedback;
COMMENT ON SCHEMA feedback IS 'Feedback Loop: unanswered questions, gap topics and gap documents (modules/feedback, ADR 0038).';
REVOKE ALL ON SCHEMA feedback FROM PUBLIC;
GRANT USAGE ON SCHEMA feedback TO agency_app;

CREATE TABLE feedback.gap_topics (
  id                    uuid        PRIMARY KEY,
  tenant_id             uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id              uuid        NOT NULL,
  name                  text        NOT NULL,
  notes                 text,
  status                text        NOT NULL,
  resolved_document_id  uuid,
  resolved_at           timestamptz,
  created_by_type       text        NOT NULL,
  created_by_id         text        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- Targets of the question and draft foreign keys, which also pin them to the same brand.
  CONSTRAINT gap_topics_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT gap_topics_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT gap_topics_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT gap_topics_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT gap_topics_name_trimmed CHECK (name = btrim(name)),
  CONSTRAINT gap_topics_notes_length CHECK (char_length(notes) BETWEEN 1 AND 1000),
  CONSTRAINT gap_topics_status_valid
    CHECK (status IN ('open', 'drafting', 'in_review', 'resolved', 'dismissed')),
  -- Resolved exactly when an approved document closed it.
  CONSTRAINT gap_topics_resolution_complete CHECK (
    (status = 'resolved') = (resolved_document_id IS NOT NULL)
    AND (resolved_document_id IS NULL) = (resolved_at IS NULL)
  ),
  CONSTRAINT gap_topics_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT gap_topics_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE feedback.gap_topics IS
  'A named gap in a brand''s documents, with the questions grouped under it and its resolution.';
-- No foreign key: a PDPA erasure of the document must never be blocked by this reference.
COMMENT ON COLUMN feedback.gap_topics.resolved_document_id IS
  'The brand_brain.documents row the approved gap document became (may since have been erased).';

-- One name per brand, ignoring case: assigning to "ที่จอดรถ" twice means the same topic.
CREATE UNIQUE INDEX gap_topics_brand_name_key
  ON feedback.gap_topics (tenant_id, brand_id, lower(name));
-- The board: a brand's topics, optionally per status, newest first.
CREATE INDEX gap_topics_brand_status_idx ON feedback.gap_topics (tenant_id, brand_id, status, id);

CREATE TRIGGER gap_topics_set_updated_at BEFORE UPDATE ON feedback.gap_topics
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE feedback.gap_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback.gap_topics FORCE ROW LEVEL SECURITY;

CREATE POLICY gap_topics_tenant_isolation ON feedback.gap_topics
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: a topic is dismissed, so its history stays with the audit log.
GRANT SELECT, INSERT, UPDATE ON feedback.gap_topics TO agency_app;

CREATE TABLE feedback.questions (
  id               uuid        PRIMARY KEY,
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid        NOT NULL,
  channel          text        NOT NULL,
  text             text        NOT NULL,
  context          text,
  redacted_items   bigint      NOT NULL DEFAULT 0,
  occurred_at      timestamptz NOT NULL,
  topic_id         uuid,
  recorded_by_type text        NOT NULL,
  recorded_by_id   text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- Target of the draft-source foreign key.
  CONSTRAINT questions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT questions_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- A question joins a topic of its own brand only (MATCH SIMPLE: unchecked while unassigned).
  CONSTRAINT questions_topic_fk FOREIGN KEY (tenant_id, brand_id, topic_id)
    REFERENCES feedback.gap_topics (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT questions_channel_valid
    CHECK (channel IN ('claude_chat', 'line', 'web', 'console', 'other')),
  CONSTRAINT questions_text_length CHECK (char_length(text) BETWEEN 1 AND 1000),
  CONSTRAINT questions_context_length CHECK (char_length(context) BETWEEN 1 AND 500),
  CONSTRAINT questions_redacted_items_valid CHECK (redacted_items BETWEEN 0 AND 1000),
  CONSTRAINT questions_recorded_by_type_valid
    CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT questions_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE feedback.questions IS
  'Questions the agent could not answer from Brand Brain; de-identified (redacted) before storage.';
COMMENT ON COLUMN feedback.questions.text IS
  'Customer wording with emails, phone, ID, card numbers and LINE IDs replaced by placeholders.';
COMMENT ON COLUMN feedback.questions.redacted_items IS
  'How many identifiers redaction removed from the text and context (count only, never the items).';

-- The weekly grouping (one brand, one Bangkok week) and a topic's questions.
CREATE INDEX questions_brand_occurred_idx ON feedback.questions (tenant_id, brand_id, occurred_at, id);
CREATE INDEX questions_topic_idx ON feedback.questions (tenant_id, brand_id, topic_id)
  WHERE topic_id IS NOT NULL;

CREATE TRIGGER questions_set_updated_at BEFORE UPDATE ON feedback.questions
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE feedback.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback.questions FORCE ROW LEVEL SECURITY;

CREATE POLICY questions_tenant_isolation ON feedback.questions
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- UPDATE assigns a topic. Erasing questions on a retention schedule is the paused PDPA work.
GRANT SELECT, INSERT, UPDATE ON feedback.questions TO agency_app;

CREATE TABLE feedback.gap_documents (
  id                 uuid        PRIMARY KEY,
  tenant_id          uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id           uuid        NOT NULL,
  topic_id           uuid        NOT NULL,
  title              text        NOT NULL,
  kind               text        NOT NULL,
  body               text        NOT NULL,
  status             text        NOT NULL,
  review_approval_id uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  submitted_at       timestamptz,
  submitted_by_type  text,
  submitted_by_id    text,
  decision           text,
  decided_by         uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at         timestamptz,
  decision_comment   text,
  brand_document_id  uuid,
  created_by_type    text        NOT NULL,
  created_by_id      text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Target of the source foreign key.
  CONSTRAINT gap_documents_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT gap_documents_topic_fk FOREIGN KEY (tenant_id, brand_id, topic_id)
    REFERENCES feedback.gap_topics (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT gap_documents_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
  -- brand-brain DOCUMENT_KINDS without 'testimonial': a drafted testimonial would be invented.
  CONSTRAINT gap_documents_kind_valid
    CHECK (kind IN ('service_doc', 'website', 'faq', 'policy', 'note')),
  CONSTRAINT gap_documents_body_length CHECK (char_length(body) BETWEEN 1 AND 20000),
  CONSTRAINT gap_documents_status_valid
    CHECK (status IN ('draft', 'in_review', 'changes_requested', 'approved', 'discarded')),
  CONSTRAINT gap_documents_submission_complete CHECK (
    (submitted_at IS NULL) = (submitted_by_type IS NULL)
    AND (submitted_at IS NULL) = (submitted_by_id IS NULL)
    AND (submitted_at IS NULL) = (review_approval_id IS NULL)
  ),
  CONSTRAINT gap_documents_submitted_by_type_valid
    CHECK (submitted_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT gap_documents_submitted_by_id_length
    CHECK (char_length(submitted_by_id) BETWEEN 1 AND 200),
  CONSTRAINT gap_documents_review_open
    CHECK (status <> 'in_review' OR (review_approval_id IS NOT NULL AND decision IS NULL)),
  CONSTRAINT gap_documents_decision_valid CHECK (decision IN ('approved', 'changes_requested')),
  CONSTRAINT gap_documents_decision_complete CHECK (
    (decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT gap_documents_decision_comment_length
    CHECK (char_length(decision_comment) BETWEEN 1 AND 2000),
  CONSTRAINT gap_documents_comment_needs_decision
    CHECK (decision_comment IS NULL OR decision IS NOT NULL),
  -- Approved means a person approved it and Brand Brain holds it (§8.12 DoD).
  CONSTRAINT gap_documents_approved_by_a_person CHECK (
    (status = 'approved') = (brand_document_id IS NOT NULL)
    AND (status <> 'approved' OR (decision = 'approved' AND review_approval_id IS NOT NULL))
  ),
  CONSTRAINT gap_documents_changes_explained CHECK (
    status <> 'changes_requested'
    OR (decision = 'changes_requested' AND decision_comment IS NOT NULL)
  ),
  CONSTRAINT gap_documents_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT gap_documents_created_by_id_length
    CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE feedback.gap_documents IS
  'Documents drafted to close a gap topic, reviewed through approvals before they enter Brand Brain.';
COMMENT ON COLUMN feedback.gap_documents.decision_comment IS
  'Free text from the reviewer (may name people); never copied into audit metadata.';
-- No foreign key: a PDPA erasure of the document must never be blocked by this reference.
COMMENT ON COLUMN feedback.gap_documents.brand_document_id IS
  'The brand_brain.documents row added on approval (may since have been erased).';

-- At most one draft being worked on or reviewed per topic.
CREATE UNIQUE INDEX gap_documents_one_live_per_topic_key ON feedback.gap_documents (tenant_id, topic_id)
  WHERE status IN ('draft', 'in_review', 'changes_requested');
-- The review list (per status, newest first), a topic's drafts and the foreign keys.
CREATE INDEX gap_documents_brand_status_idx
  ON feedback.gap_documents (tenant_id, brand_id, status, id);
CREATE INDEX gap_documents_topic_idx ON feedback.gap_documents (tenant_id, brand_id, topic_id, id);
CREATE INDEX gap_documents_review_approval_idx ON feedback.gap_documents (review_approval_id)
  WHERE review_approval_id IS NOT NULL;
CREATE INDEX gap_documents_decided_by_idx ON feedback.gap_documents (decided_by)
  WHERE decided_by IS NOT NULL;

CREATE TRIGGER gap_documents_set_updated_at BEFORE UPDATE ON feedback.gap_documents
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE feedback.gap_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback.gap_documents FORCE ROW LEVEL SECURITY;

CREATE POLICY gap_documents_tenant_isolation ON feedback.gap_documents
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: a draft is discarded, so the review history stays with the audit log.
GRANT SELECT, INSERT, UPDATE ON feedback.gap_documents TO agency_app;

CREATE TABLE feedback.gap_document_sources (
  tenant_id    uuid        NOT NULL,
  document_id  uuid        NOT NULL,
  question_id  uuid        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- The primary key also serves the draft foreign key.
  CONSTRAINT gap_document_sources_pkey PRIMARY KEY (tenant_id, document_id, question_id),
  CONSTRAINT gap_document_sources_document_fk FOREIGN KEY (tenant_id, document_id)
    REFERENCES feedback.gap_documents (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT gap_document_sources_question_fk FOREIGN KEY (tenant_id, question_id)
    REFERENCES feedback.questions (tenant_id, id) ON DELETE RESTRICT
);

COMMENT ON TABLE feedback.gap_document_sources IS
  'The unanswered questions a gap document cites as its reason to exist.';

CREATE INDEX gap_document_sources_question_idx
  ON feedback.gap_document_sources (tenant_id, question_id);

CREATE TRIGGER gap_document_sources_set_updated_at BEFORE UPDATE ON feedback.gap_document_sources
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE feedback.gap_document_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback.gap_document_sources FORCE ROW LEVEL SECURITY;

CREATE POLICY gap_document_sources_tenant_isolation ON feedback.gap_document_sources
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- DELETE replaces the citations while a draft is still being edited (the module refuses it once
-- the draft is submitted). No UPDATE: a citation is added or removed, never changed.
GRANT SELECT, INSERT, DELETE ON feedback.gap_document_sources TO agency_app;
