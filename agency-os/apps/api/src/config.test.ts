import { loadConfig } from '@agency-os/config';
import { generateBookingKey } from '@agency-os/booking';
import { generateVaultKey } from '@agency-os/vault';
import { describe, expect, it } from 'vitest';
import { apiConfigSchema } from './config.js';

const minimal = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://app:pw@localhost:5432/agency_os',
  OIDC_ISSUER: 'http://localhost:8081/',
  OIDC_AUDIENCE: 'agency-os-api',
  OIDC_JWKS_URL: 'http://localhost:8081/.well-known/jwks.json',
};

const BOOKING_KEYS = {
  BOOKING_DATA_KEYS: `b1:${generateBookingKey()}`,
  BOOKING_DATA_ACTIVE_KEY_ID: 'b1',
  BOOKING_LOOKUP_KEY: generateBookingKey(),
};

const issuesOf = (environment: Record<string, string>) => {
  const result = loadConfig(apiConfigSchema, environment);
  return result.ok ? [] : (result.error.details?.['issues'] as { path: string; message: string }[]);
};

describe('apiConfigSchema', () => {
  it('applies safe defaults in development', () => {
    const result = loadConfig(apiConfigSchema, minimal);
    expect(result.ok).toBe(true);
    const config = result.ok ? result.value : undefined;
    expect(config).toMatchObject({
      LOG_LEVEL: 'info',
      HOST: '0.0.0.0',
      PORT: 8080,
      TRUST_PROXY: false,
      DATABASE_POOL_MAX: 10,
      RATE_LIMIT_PER_MINUTE: 300,
      MEDIA_QUOTA_BYTES: 5_368_709_120,
      SERVICE_VERSION: '0.0.0',
    });
    expect(config?.DATABASE_URL.reveal().hostname).toBe('localhost');
    expect(config?.OIDC_ISSUER).toBe('http://localhost:8081/');
  });

  it('parses explicit values', () => {
    const result = loadConfig(apiConfigSchema, {
      ...minimal,
      PORT: '3000',
      TRUST_PROXY: 'true',
      RATE_LIMIT_PER_MINUTE: '60',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://collector:4318/v1/traces',
    });
    expect(result.ok && result.value.PORT).toBe(3000);
    expect(result.ok && result.value.TRUST_PROXY).toBe(true);
    expect(result.ok && result.value.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.port).toBe('4318');
  });

  it('takes a media link key of 32 bytes only', () => {
    const load = (MEDIA_LINK_KEY: string) =>
      loadConfig(apiConfigSchema, { ...minimal, MEDIA_LINK_KEY });
    expect(load(Buffer.alloc(32, 1).toString('base64')).ok).toBe(true);
    expect(load('short').ok).toBe(false);
  });

  it('takes an absolute media folder only', () => {
    const load = (MEDIA_ROOT: string) => loadConfig(apiConfigSchema, { ...minimal, MEDIA_ROOT });
    const good = load('/var/lib/agency-os/media');
    expect(good.ok && good.value.MEDIA_ROOT).toBe('/var/lib/agency-os/media');
    expect(load('media').ok).toBe(false);
  });

  it('configures provisioning only with its database role, Keycloak URL and client secret together', () => {
    const full = {
      ...minimal,
      DATABASE_PROVISIONER_URL: 'postgres://provisioner:pw@localhost:5432/agency_os',
      KEYCLOAK_ADMIN_URL: 'http://keycloak:8080',
      KEYCLOAK_PROVISIONER_CLIENT_SECRET: 'not-a-real-secret',
    };
    const result = loadConfig(apiConfigSchema, full);
    expect(result.ok && result.value.KEYCLOAK_REALM).toBe('agency-os');
    expect(result.ok && result.value.KEYCLOAK_PROVISIONER_CLIENT_ID).toBe('agency-os-provisioner');
    expect(result.ok && result.value.KEYCLOAK_PROVISIONER_CLIENT_SECRET?.reveal()).toBe(
      'not-a-real-secret',
    );
    const { KEYCLOAK_ADMIN_URL: _omitted, ...partial } = full;
    expect(issuesOf(partial).map((issue) => issue.path)).toEqual(['DATABASE_PROVISIONER_URL']);
    expect(issuesOf({ ...full, KEYCLOAK_REALM: 'agency os' }).map((issue) => issue.path)).toEqual([
      'KEYCLOAK_REALM',
    ]);
  });

  it('requires database TLS and https identity endpoints in production', () => {
    const paths = issuesOf({ ...minimal, NODE_ENV: 'production' }).map((issue) => issue.path);
    expect(paths.sort()).toEqual([
      'BOOKING_DATA_KEYS',
      'DATABASE_TLS_CA',
      'OIDC_ISSUER',
      'OIDC_JWKS_URL',
      'VALKEY_URL',
      'VOYAGE_API_KEY',
    ]);
  });

  it('accepts a hardened production configuration', () => {
    const result = loadConfig(apiConfigSchema, {
      ...minimal,
      NODE_ENV: 'production',
      DATABASE_TLS_CA: '-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----',
      OIDC_ISSUER: 'https://auth.agency-os.example/',
      OIDC_JWKS_URL: 'https://auth.agency-os.example/.well-known/jwks.json',
      VALKEY_URL: 'rediss://cache.agency-os.internal:6379',
      VOYAGE_API_KEY: 'pa-test-not-a-real-key',
      ...BOOKING_KEYS,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a non-postgres database URL and a missing audience', () => {
    const paths = issuesOf({ ...minimal, DATABASE_URL: 'mysql://x/y', OIDC_AUDIENCE: '' }).map(
      (i) => i.path,
    );
    expect(paths.sort()).toEqual(['DATABASE_URL', 'OIDC_AUDIENCE']);
  });

  it('rejects a plaintext Valkey URL in production', () => {
    const paths = issuesOf({
      ...minimal,
      NODE_ENV: 'production',
      DATABASE_TLS_CA: 'ca',
      OIDC_ISSUER: 'https://auth.agency-os.example/',
      OIDC_JWKS_URL: 'https://auth.agency-os.example/.well-known/jwks.json',
      VALKEY_URL: 'redis://cache:6379',
      VOYAGE_API_KEY: 'pa-test-not-a-real-key',
      ...BOOKING_KEYS,
    }).map((issue) => issue.path);
    expect(paths).toEqual(['VALKEY_URL']);
  });

  describe('vault keys (sealing Meta tokens)', () => {
    const key = generateVaultKey('k1');
    const keys = `k1:${key.publicKey}`;

    it('parses the public keys and the active id together', () => {
      const result = loadConfig(apiConfigSchema, {
        ...minimal,
        VAULT_PUBLIC_KEYS: keys,
        VAULT_ACTIVE_KEY_ID: 'k1',
      });
      expect(result.ok && result.value.VAULT_PUBLIC_KEYS?.has('k1')).toBe(true);
    });

    it('is optional', () => {
      const result = loadConfig(apiConfigSchema, minimal);
      expect(result.ok && result.value.VAULT_PUBLIC_KEYS).toBeUndefined();
    });

    it.each([
      [{ VAULT_PUBLIC_KEYS: keys }],
      [{ VAULT_ACTIVE_KEY_ID: 'k1' }],
      [{ VAULT_PUBLIC_KEYS: keys, VAULT_ACTIVE_KEY_ID: 'k2' }],
    ])('refuses half a configuration or an unknown active id (%#)', (extra) => {
      expect(issuesOf({ ...minimal, ...extra })).toEqual([
        expect.objectContaining({ path: 'VAULT_ACTIVE_KEY_ID' }),
      ]);
    });

    it('refuses a private key or garbage where public keys belong', () => {
      for (const value of [`k1:${key.privateKey}`, 'k1:not-base64!', 'nonsense']) {
        expect(
          issuesOf({ ...minimal, VAULT_PUBLIC_KEYS: value, VAULT_ACTIVE_KEY_ID: 'k1' }).map(
            (issue) => issue.path,
          ),
        ).toContain('VAULT_PUBLIC_KEYS');
      }
    });
  });

  describe('booking data keys (customer personal data)', () => {
    it('parses the data keys, the active id and the lookup key together', () => {
      const result = loadConfig(apiConfigSchema, { ...minimal, ...BOOKING_KEYS });
      expect(result.ok && result.value.BOOKING_DATA_KEYS?.has('b1')).toBe(true);
      expect(result.ok && result.value.BOOKING_LOOKUP_KEY?.type).toBe('secret');
    });

    it('is optional outside production', () => {
      const result = loadConfig(apiConfigSchema, minimal);
      expect(result.ok && result.value.BOOKING_DATA_KEYS).toBeUndefined();
    });

    it.each([
      [{ BOOKING_DATA_KEYS: BOOKING_KEYS.BOOKING_DATA_KEYS }],
      [{ BOOKING_LOOKUP_KEY: BOOKING_KEYS.BOOKING_LOOKUP_KEY }],
      [{ ...BOOKING_KEYS, BOOKING_LOOKUP_KEY: undefined }],
    ])('refuses part of the configuration (%#)', (extra) => {
      const environment = Object.fromEntries(
        Object.entries({ ...minimal, ...extra }).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      );
      expect(issuesOf(environment)).toEqual([
        expect.objectContaining({ path: 'BOOKING_DATA_KEYS' }),
      ]);
    });

    it('refuses an active id that is not among the keys', () => {
      expect(issuesOf({ ...minimal, ...BOOKING_KEYS, BOOKING_DATA_ACTIVE_KEY_ID: 'b2' })).toEqual([
        expect.objectContaining({ path: 'BOOKING_DATA_ACTIVE_KEY_ID' }),
      ]);
    });

    it('refuses keys of the wrong size without echoing them', () => {
      const short = Buffer.alloc(16, 1).toString('base64');
      const issues = issuesOf({
        ...minimal,
        ...BOOKING_KEYS,
        BOOKING_DATA_KEYS: `b1:${short}`,
        BOOKING_LOOKUP_KEY: short,
      });
      expect(issues.map((issue) => issue.path).sort()).toEqual([
        'BOOKING_DATA_KEYS',
        'BOOKING_LOOKUP_KEY',
      ]);
      expect(JSON.stringify(issues)).not.toContain(short);
    });
  });
});
