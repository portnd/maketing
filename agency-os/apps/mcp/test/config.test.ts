import { loadConfig } from '@agency-os/config';
import { describe, expect, it } from 'vitest';
import { mcpConfigSchema } from '../src/config.js';

const minimal = {
  NODE_ENV: 'development',
  PUBLIC_URL: 'http://localhost:58090',
  OIDC_ISSUER: 'http://keycloak.localhost:58180/realms/agency-os',
  OIDC_JWKS_URL: 'http://keycloak.localhost:58180/realms/agency-os/protocol/openid-connect/certs',
  API_URL: 'http://localhost:58080',
};

describe('mcp config', () => {
  it('applies defaults', () => {
    const result = loadConfig(mcpConfigSchema, minimal);
    expect(result.ok && result.value).toMatchObject({
      PORT: 8090,
      HOST: '0.0.0.0',
      OIDC_AUDIENCE: 'agency-os-api',
      TRUST_PROXY: false,
      RATE_LIMIT_PER_MINUTE: 120,
    });
  });

  it('requires https for the public URL in production', () => {
    const result = loadConfig(mcpConfigSchema, { ...minimal, NODE_ENV: 'production' });
    expect(result.ok).toBe(false);
    expect(
      loadConfig(mcpConfigSchema, {
        ...minimal,
        NODE_ENV: 'production',
        PUBLIC_URL: 'https://mcp.example',
      }).ok,
    ).toBe(true);
  });

  it.each(['PUBLIC_URL', 'OIDC_ISSUER', 'OIDC_JWKS_URL', 'API_URL'])('requires %s', (key) => {
    const { [key]: _omitted, ...rest } = minimal as Record<string, string>;
    expect(loadConfig(mcpConfigSchema, rest).ok).toBe(false);
  });
});
