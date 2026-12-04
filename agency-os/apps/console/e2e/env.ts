/**
 * Fixture values for the end-to-end tests against the local stack (`compose.yaml` and
 * infra/dev/keycloak). Local development only: none of these is used in any deployment.
 */
// CI reserves these ports (net.ipv4.ip_local_reserved_ports in .github/workflows/ci.yml):
// change both together.
const ports = {
  postgres: 55432,
  valkey: 56379,
  keycloak: 58180,
  api: 58080,
  console: 53000,
};

export const E2E = {
  ownerDatabaseUrl: `postgres://agency_owner:agency_owner_local_only@localhost:${String(ports.postgres)}/agency_os`,
  appDatabaseUrl: `postgres://agency_app_dev:agency_app_dev_local_only@localhost:${String(ports.postgres)}/agency_os`,
  // The provisioning pool (ADR 0048): a login role in agency_provisioner.
  provisionerDatabaseUrl: `postgres://agency_provisioner_dev:agency_provisioner_dev_local_only@localhost:${String(ports.postgres)}/agency_os`,
  keycloakUrl: `http://localhost:${String(ports.keycloak)}`,
  // The realm's provisioning service account (infra/dev/keycloak).
  provisionerClientSecret: 'provisioner-dev-secret-local-only',
  issuer: `http://localhost:${String(ports.keycloak)}/realms/agency-os`,
  apiUrl: `http://localhost:${String(ports.api)}`,
  consoleUrl: `http://localhost:${String(ports.console)}`,
  valkeyUrl: `redis://localhost:${String(ports.valkey)}`,
  ports,
  userSubject: 'e2e00000-0000-4000-8000-000000000001',
  username: 'e2e-owner',
  // The client's approver (client_approver in the e2e tenant): signs in to the Client Portal.
  clientSubject: 'e2e00000-0000-4000-8000-000000000002',
  clientUsername: 'e2e-client',
  password: 'e2e-password-local-only',
  clientSecret: 'console-dev-secret-local-only',
  // 32 fixed bytes, base64url: the login-state key for local runs only.
  loginStateKey: Buffer.alloc(32, 42).toString('base64url'),
};
