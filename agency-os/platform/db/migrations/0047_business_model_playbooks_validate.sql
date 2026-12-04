-- Business-model playbooks (ADR 0049), step 2: validates the widened conversion CHECKs added
-- NOT VALID in 0046. VALIDATE takes only a SHARE UPDATE EXCLUSIVE lock, so reads and writes
-- continue meanwhile.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE content.items VALIDATE CONSTRAINT items_goal_in_conversions;
ALTER TABLE growth.lessons VALIDATE CONSTRAINT lessons_scope_goal_in_conversions;
ALTER TABLE insight.personas VALIDATE CONSTRAINT personas_lead_goal_fits_audience;
