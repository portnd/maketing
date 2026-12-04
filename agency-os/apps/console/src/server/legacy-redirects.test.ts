import { describe, expect, it } from 'vitest';
import { LEGACY_REDIRECTS } from './legacy-redirects.js';

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const BRAND = `/t/:tenantId(${UUID})/brands/:brandId(${UUID})`;

// The same pattern as a literal, to check which segments Next.js will accept.
const UUID_SEGMENT =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

describe('legacy console redirects', () => {
  it('sends the old launch dossier and its export to the brand research tab, permanently', () => {
    expect(LEGACY_REDIRECTS).toEqual([
      {
        source: `${BRAND}/launch/dossier`,
        destination: '/t/:tenantId/brands/:brandId/research/dossier',
        permanent: true,
      },
      {
        source: `${BRAND}/launch/dossier/export`,
        destination: '/t/:tenantId/brands/:brandId/research/dossier/export',
        permanent: true,
      },
    ]);
  });

  it('constrains tenant and brand to UUIDs, so no other value reaches a destination', () => {
    expect(UUID_SEGMENT.test('0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).toBe(true);
    for (const segment of [
      'evil.example',
      '..%2F..%2Fevil',
      '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5bx',
    ]) {
      expect(UUID_SEGMENT.test(segment)).toBe(false);
    }
    expect(UUID_SEGMENT.source).toBe(`^${UUID}$`);
  });

  it('keeps every destination on this site', () => {
    for (const redirect of LEGACY_REDIRECTS) {
      expect(redirect.destination.startsWith('/t/:tenantId/brands/:brandId/')).toBe(true);
    }
  });
});
