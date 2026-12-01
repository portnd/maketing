import { describe, expect, it } from 'vitest';
import { TEST_LOGIN_STATE_KEY } from '../../test/fakes';
import { buildRuntime } from './runtime';

describe('buildRuntime', () => {
  it('fails fast and names the bad variables without echoing their values', () => {
    expect(() =>
      buildRuntime({ OIDC_CLIENT_SECRET: 'super-secret-value', LOGIN_STATE_KEY: 'short' }),
    ).toThrow(/APP_URL.*LOGIN_STATE_KEY/s);
    const thrown = (() => {
      try {
        buildRuntime({ OIDC_CLIENT_SECRET: 'super-secret-value' });
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).not.toContain('super-secret-value');
  });

  it('wires the configured services', async () => {
    const runtime = buildRuntime({
      APP_URL: 'http://localhost:3000',
      OIDC_ISSUER: 'http://localhost:8180/realms/agency-os',
      OIDC_CLIENT_ID: 'agency-os-console',
      OIDC_CLIENT_SECRET: 'secret',
      API_URL: 'http://localhost:8080',
      // Nothing listens here; the client keeps retrying in the background.
      VALKEY_URL: 'redis://127.0.0.1:1',
      LOGIN_STATE_KEY: TEST_LOGIN_STATE_KEY,
    });
    expect(runtime.config.APP_URL.href).toBe('http://localhost:3000/');
    expect(runtime.clock.now()).toBeInstanceOf(Date);
    // Valkey unavailable: reading a session fails fast instead of hanging.
    await expect(runtime.store.read('A'.repeat(43))).rejects.toThrow();
  });
});
