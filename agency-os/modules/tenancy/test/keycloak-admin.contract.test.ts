/**
 * Contract test for the Keycloak adapter against the real development Keycloak: the image pinned
 * in compose.yaml and the realm in infra/dev/keycloak/, so the `agency-os-provisioner` service
 * account is exactly what local development and stage 0 configure (ADR 0045).
 */
import { systemClock } from '@agency-os/kernel';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Email } from '../src/domain/values.js';
import { createKeycloakAdmin } from '../src/infrastructure/keycloak-admin.js';

/** Must match the keycloak service in compose.yaml and infra/internal/compose.yaml. */
const KEYCLOAK_IMAGE =
  'quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3';
const REALM_FILE = fileURLToPath(
  new URL('../../../infra/dev/keycloak/agency-os-realm.json', import.meta.url),
);
const CLIENT_SECRET = 'provisioner-dev-secret-local-only';

/**
 * The dev realm as is, except `sslRequired`: Testcontainers reaches Keycloak through Docker's port
 * forwarding, whose source address Keycloak does not count as local, so "external" would demand
 * HTTPS. Every client, scope and role mapping under test is unchanged.
 */
function realmForTest(): string {
  const realm = JSON.parse(readFileSync(REALM_FILE, 'utf8')) as Record<string, unknown>;
  return JSON.stringify({ ...realm, sslRequired: 'none' });
}

let container: StartedTestContainer;
let baseUrl: URL;

beforeAll(async () => {
  container = await new GenericContainer(KEYCLOAK_IMAGE)
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({ KC_HEALTH_ENABLED: 'true' })
    .withCopyContentToContainer([
      { content: realmForTest(), target: '/opt/keycloak/data/import/agency-os-realm.json' },
    ])
    .withExposedPorts(8080, 9000)
    .withWaitStrategy(Wait.forHttp('/health/ready', 9000).forStatusCode(200))
    .withStartupTimeout(180_000)
    .start();
  baseUrl = new URL(`http://${container.getHost()}:${String(container.getMappedPort(8080))}`);
}, 240_000);

afterAll(async () => {
  await container.stop();
});

const random = { bytes: (length: number) => new Uint8Array(randomBytes(length)) };

function adapter(clientSecret = CLIENT_SECRET) {
  return createKeycloakAdmin(
    { baseUrl, realm: 'agency-os', clientId: 'agency-os-provisioner', clientSecret },
    { random, clock: systemClock },
  );
}

const freshEmail = () => `invitee-${randomBytes(4).toString('hex')}@je-solar.test` as Email;

/** Reads a user back through the service account, to see what the adapter really did. */
async function inspect(email: Email): Promise<Record<string, unknown>> {
  const token = await serviceToken();
  const users = await fetch(
    new URL(
      `admin/realms/agency-os/users?email=${encodeURIComponent(email)}&exact=true&briefRepresentation=false`,
      baseUrl.href,
    ),
    { headers: { authorization: `Bearer ${token}` } },
  );
  const list = (await users.json()) as Record<string, unknown>[];
  expect(list).toHaveLength(1);
  return list[0] ?? {};
}

async function serviceToken(): Promise<string> {
  const response = await fetch(
    new URL('realms/agency-os/protocol/openid-connect/token', baseUrl.href),
    {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: 'agency-os-provisioner',
        client_secret: CLIENT_SECRET,
      }),
    },
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { access_token: string }).access_token;
}

describe('Keycloak admin adapter (contract, dev realm)', () => {
  it('creates an account that must set a password and an authenticator at first sign-in', async () => {
    const email = freshEmail();
    const created = await adapter().ensureAccount({
      email,
      displayName: 'Somchai Jaidee',
      unusedSince: new Date(Date.now() - 60_000),
    });
    if (!created.ok) throw created.error;
    expect(created.value.temporaryPassword).toMatch(/^[A-Za-z0-9_-]{20}$/);
    const user = await inspect(email);
    expect(user).toMatchObject({
      id: created.value.subject,
      username: email,
      email,
      enabled: true,
      emailVerified: false,
      firstName: 'Somchai',
      lastName: 'Jaidee',
    });
    expect(user['requiredActions']).toEqual(
      expect.arrayContaining(['UPDATE_PASSWORD', 'CONFIGURE_TOTP']),
    );
  });

  it('is idempotent by email: a retry refreshes the unused one-time password, same account', async () => {
    const email = freshEmail();
    const unusedSince = new Date(Date.now() - 60_000);
    const first = await adapter().ensureAccount({ email, displayName: 'Somchai', unusedSince });
    const second = await adapter().ensureAccount({ email, displayName: 'Somchai', unusedSince });
    if (!first.ok || !second.ok) throw new Error('ensureAccount failed');
    expect(second.value.subject).toBe(first.value.subject);
    expect(second.value.temporaryPassword).toBeDefined();
    expect(second.value.temporaryPassword).not.toBe(first.value.temporaryPassword);
  });

  it('only links an account that existed before the invitation', async () => {
    const email = freshEmail();
    const first = await adapter().ensureAccount({
      email,
      displayName: 'Somchai',
      unusedSince: new Date(0),
    });
    const later = await adapter().ensureAccount({
      email,
      displayName: 'Somchai',
      unusedSince: new Date(Date.now() + 60_000),
    });
    if (!first.ok || !later.ok) throw new Error('ensureAccount failed');
    expect(later.value).toEqual({ subject: first.value.subject });
  });

  it('links the e2e owner already in the realm without touching its password', async () => {
    const linked = await adapter().ensureAccount({
      email: 'e2e-owner@agency-os.test' as Email,
      displayName: 'E2E Owner',
      unusedSince: new Date(0),
    });
    expect(linked).toEqual({
      ok: true,
      value: { subject: 'e2e00000-0000-4000-8000-000000000001' },
    });
  });

  it('fails closed with a wrong client secret', async () => {
    const result = await adapter('wrong-secret').ensureAccount({
      email: freshEmail(),
      displayName: 'X',
      unusedSince: new Date(),
    });
    expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('gives the service account user management only, not realm or client administration', async () => {
    const token = await serviceToken();
    const headers = { authorization: `Bearer ${token}` };
    const clients = await fetch(new URL('admin/realms/agency-os/clients', baseUrl.href), {
      headers,
    });
    const realm = await fetch(new URL('admin/realms/agency-os', baseUrl.href), {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ registrationAllowed: true }),
    });
    const master = await fetch(new URL('admin/realms/master/users', baseUrl.href), { headers });
    expect(clients.status).toBe(403);
    expect(realm.status).toBe(403);
    expect([401, 403]).toContain(master.status);
  });
});
