-- Caps approval kinds at 100 characters, matching the approvals domain
-- (MAX_KIND_LENGTH), so the database never accepts a kind the application
-- would reject. Validated separately (0009) so the check never blocks writes
-- during deploy.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE core.approval_requests
  ADD CONSTRAINT approval_requests_kind_length
  CHECK (char_length(kind) <= 100) NOT VALID;
