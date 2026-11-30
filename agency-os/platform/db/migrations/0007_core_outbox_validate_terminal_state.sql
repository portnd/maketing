-- Validates the constraint added NOT VALID in 0005. VALIDATE takes only a
-- SHARE UPDATE EXCLUSIVE lock, so reads and writes continue meanwhile.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE core.outbox_events VALIDATE CONSTRAINT outbox_events_single_terminal_state;
