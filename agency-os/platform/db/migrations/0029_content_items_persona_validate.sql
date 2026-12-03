-- Validates the foreign key added NOT VALID in the insight foundation migration. VALIDATE takes
-- only a SHARE UPDATE EXCLUSIVE lock, so reads and writes continue meanwhile.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE content.items VALIDATE CONSTRAINT items_persona_fk;
