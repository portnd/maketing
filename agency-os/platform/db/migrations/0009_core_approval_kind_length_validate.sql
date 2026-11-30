-- Validates the constraint added NOT VALID in 0008. VALIDATE takes only a
-- SHARE UPDATE EXCLUSIVE lock, so reads and writes continue meanwhile.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE core.approval_requests VALIDATE CONSTRAINT approval_requests_kind_length;
