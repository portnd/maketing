import { loadConfig } from '@agency-os/config';
import { describe, expect, it } from 'vitest';
import { TEST_LOGIN_STATE_KEY } from '../../test/fakes';
import { callbackUrl, consoleConfigSchema, isSecureOrigin } from './config';

const VALID = {
  APP_URL: 'https://app.example',
  OIDC_ISSUER: 'https://login.example/realms/agency-os',
  OIDC_CLIENT_ID: 'agency-os-console',
  OIDC_CLIENT_SECRET: 'secret',
  API_URL: 'http://api:8080',
  VALKEY_URL: 'redis://console:pw@valkey:6379',
  LOGIN_STATE_KEY: TEST_LOGIN_STATE_KEY,
};

function issues(environment: Record<string, string | undefined>): string[] {
  const result = loadConfig(consoleConfigSchema, environment);
  if (result.ok) return [];
  const details = result.error.details?.['issues'] as { path: string }[];
  return details.map((issue) => issue.path);
}

describe('console configuration', () => {
  it('accepts a complete configuration and applies session defaults', () => {
    const result = loadConfig(consoleConfigSchema, VALID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.SESSION_IDLE_SECONDS).toBe(1800);
    expect(result.value.SESSION_ABSOLUTE_SECONDS).toBe(36_000);
    expect(String(result.value.OIDC_CLIENT_SECRET)).toBe('[REDACTED]');
    expect(JSON.stringify(result.value)).not.toContain('secret"');
  });

  it('names every missing variable', () => {
    expect(issues({})).toEqual(
      expect.arrayContaining([
        'APP_URL',
        'OIDC_ISSUER',
        'OIDC_CLIENT_ID',
        'OIDC_CLIENT_SECRET',
        'API_URL',
        'VALKEY_URL',
        'LOGIN_STATE_KEY',
      ]),
    );
  });

  it.each([
    ['too short', 'abc'],
    ['not base64url', `${'A'.repeat(42)}=`],
  ])('rejects a login-state key that is %s', (_case, key) => {
    expect(issues({ ...VALID, LOGIN_STATE_KEY: key })).toEqual(['LOGIN_STATE_KEY']);
  });

  it('requires an https issuer for an https console', () => {
    expect(issues({ ...VALID, OIDC_ISSUER: 'http://login.example/realms/x' })).toEqual([
      'OIDC_ISSUER',
    ]);
  });

  it('requires Valkey credentials for an https console', () => {
    expect(issues({ ...VALID, VALKEY_URL: 'redis://valkey:6379' })).toEqual(['VALKEY_URL']);
  });

  it('allows plain http everywhere for a local development console', () => {
    expect(
      issues({
        ...VALID,
        APP_URL: 'http://localhost:3000',
        OIDC_ISSUER: 'http://localhost:8180/realms/agency-os',
        VALKEY_URL: 'redis://localhost:56379',
      }),
    ).toEqual([]);
  });

  it('rejects an idle timeout longer than the absolute lifetime', () => {
    expect(
      issues({ ...VALID, SESSION_IDLE_SECONDS: '7200', SESSION_ABSOLUTE_SECONDS: '3600' }),
    ).toEqual(['SESSION_IDLE_SECONDS']);
  });

  it('takes an optional service account email to show, and checks it', () => {
    expect(
      issues({ ...VALID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sync@agency-os.iam.gserviceaccount.com' }),
    ).toEqual([]);
    expect(issues({ ...VALID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'not an email' })).toEqual([
      'GOOGLE_SERVICE_ACCOUNT_EMAIL',
    ]);
  });

  it('rejects URLs with other schemes', () => {
    expect(issues({ ...VALID, API_URL: 'ftp://api' })).toEqual(['API_URL']);
  });

  it('derives the callback URL and whether cookies are Secure from APP_URL', () => {
    expect(callbackUrl({ APP_URL: new URL('https://app.example/') }).href).toBe(
      'https://app.example/auth/callback',
    );
    expect(isSecureOrigin({ APP_URL: new URL('https://app.example') })).toBe(true);
    expect(isSecureOrigin({ APP_URL: new URL('http://localhost:3000') })).toBe(false);
  });
});
