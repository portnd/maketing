-- Docker dev stack only: the unprivileged login roles the API and the worker use (the roles they
-- join are created by the migrations). The same names and passwords as `pnpm db:dev-app-role`
-- and `pnpm db:dev-relay-role`, for local development only.
SELECT 'CREATE ROLE agency_app_dev LOGIN NOBYPASSRLS PASSWORD ''agency_app_dev_local_only'' IN ROLE agency_app'
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_app_dev') \gexec
SELECT 'CREATE ROLE agency_relay_dev LOGIN NOBYPASSRLS PASSWORD ''agency_relay_dev_local_only'' IN ROLE agency_outbox_relay'
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_relay_dev') \gexec
-- The API's provisioning pool (ADR 0048), same as `pnpm db:dev-provisioner-role`.
SELECT 'CREATE ROLE agency_provisioner_dev LOGIN NOBYPASSRLS PASSWORD ''agency_provisioner_dev_local_only'' IN ROLE agency_provisioner'
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_provisioner_dev') \gexec
