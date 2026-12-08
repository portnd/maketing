-- Lets the provisioning path stamp an invitation's created_at/updated_at with the service clock
-- (ENGINEERING_STANDARDS §3: inject Clock). invitations_expiry_window compares expires_at, which the
-- service sets from its clock, with created_at, which defaulted to the database's now(): on a
-- fixed test clock every insert failed once now() passed the 72-hour expiry (from 2026-12-07),
-- and in production the two clocks could drift apart. Column grants only; no data changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

GRANT INSERT (created_at, updated_at) ON core.invitations TO agency_provisioner;
