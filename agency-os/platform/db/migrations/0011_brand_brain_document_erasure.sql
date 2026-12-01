-- PDPA erasure of brand documents (ADR 0024). The application role may delete a document;
-- its chunks and embeddings go with it through the existing ON DELETE CASCADE foreign key.
-- Brands and profiles stay non-deletable: removing them is offboarding, a separate use case.
-- Every deletion runs through BrandBrainService.eraseDocument, which writes an audit event
-- in the same transaction; the audit row names only the document id, never its content.

-- Fail fast instead of queueing behind long-held locks.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

GRANT DELETE ON brand_brain.documents, brand_brain.document_chunks TO agency_app;
