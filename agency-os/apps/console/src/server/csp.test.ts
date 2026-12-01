import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, originOf } from './csp';

const BASE = {
  nonce: 'abc123',
  development: false,
  secureOrigin: true,
  identityProviderOrigin: 'https://login.example',
};

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split('; ').map((directive) => {
      const [name = '', ...values] = directive.split(' ');
      return [name, values.join(' ')];
    }),
  );
}

describe('contentSecurityPolicy', () => {
  it('allows scripts and styles only with the nonce, and nothing that evaluates strings', () => {
    const csp = directives(contentSecurityPolicy(BASE));
    expect(csp.get('script-src')).toBe("'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp.get('style-src')).toBe("'self' 'nonce-abc123'");
    expect(csp.get('object-src')).toBe("'none'");
    expect(csp.get('frame-ancestors')).toBe("'none'");
    expect(csp.get('base-uri')).toBe("'self'");
    expect(csp.get('default-src')).toBe("'self'");
  });

  it('lets forms go only to the console and the identity provider (sign-out redirect)', () => {
    expect(directives(contentSecurityPolicy(BASE)).get('form-action')).toBe(
      "'self' https://login.example",
    );
    expect(
      directives(contentSecurityPolicy({ ...BASE, identityProviderOrigin: undefined })).get(
        'form-action',
      ),
    ).toBe("'self'");
  });

  it('upgrades insecure requests only on an https console', () => {
    expect(directives(contentSecurityPolicy(BASE)).has('upgrade-insecure-requests')).toBe(true);
    expect(
      directives(contentSecurityPolicy({ ...BASE, secureOrigin: false })).has(
        'upgrade-insecure-requests',
      ),
    ).toBe(false);
  });

  it('allows eval only in development', () => {
    expect(contentSecurityPolicy(BASE)).not.toContain('unsafe-eval');
    expect(
      directives(contentSecurityPolicy({ ...BASE, development: true })).get('script-src'),
    ).toContain("'unsafe-eval'");
  });

  it('never allows inline scripts by keyword', () => {
    expect(contentSecurityPolicy({ ...BASE, development: true })).not.toContain('unsafe-inline');
  });
});

describe('originOf', () => {
  it.each([
    ['https://login.example/realms/agency-os', 'https://login.example'],
    ['http://localhost:58180/realms/agency-os', 'http://localhost:58180'],
    [undefined, undefined],
    ['not a url', undefined],
    ['javascript:alert(1)', undefined],
  ])('%j → %j', (value, expected) => {
    expect(originOf(value)).toBe(expected);
  });
});
