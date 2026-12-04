-- Login roles for the API/worker (RLS-scoped agency_app), the outbox relay and the API's
-- provisioning pool (agency_provisioner, ADR 0048). The group roles come from the migrations;
-- these only add logins. Safe to run on every deploy.
SELECT format('CREATE ROLE agency_app_login LOGIN NOBYPASSRLS IN ROLE agency_app PASSWORD %L', :'app_pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_app_login') \gexec
SELECT format('ALTER ROLE agency_app_login PASSWORD %L', :'app_pw') \gexec
SELECT format('CREATE ROLE agency_relay_login LOGIN NOBYPASSRLS IN ROLE agency_outbox_relay PASSWORD %L', :'relay_pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_relay_login') \gexec
SELECT format('ALTER ROLE agency_relay_login PASSWORD %L', :'relay_pw') \gexec
SELECT format('CREATE ROLE agency_provisioner_login LOGIN NOBYPASSRLS IN ROLE agency_provisioner PASSWORD %L', :'provisioner_pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agency_provisioner_login') \gexec
SELECT format('ALTER ROLE agency_provisioner_login PASSWORD %L', :'provisioner_pw') \gexec
GRANT CONNECT ON DATABASE agency_os TO agency_app_login, agency_relay_login, agency_provisioner_login;
