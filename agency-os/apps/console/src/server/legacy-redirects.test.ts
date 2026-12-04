import { describe, expect, it } from 'vitest';
import { LEGACY_REDIRECTS } from './legacy-redirects.js';

/** Turns a Next.js path pattern with `:name(regex)` segments into an anchored RegExp. */
function toRegExp(source: string): RegExp {
  const pattern = source.replace(/:\w+\(([^)]+)\)/g, '($1)');
  return new RegExp(`^${pattern}$`);
}

const TENANT = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const BRAND = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6c';

describe('legacy console redirects', () => {
  it('sends the old launch dossier and its export to the brand research tab, permanently', () => {
    expect(
      LEGACY_REDIRECTS.map((r) => [r.source.endsWith('/launch/dossier'), r.destination]),
    ).toEqual([
      [true, '/t/:tenantId/brands/:brandId/research/dossier'],
      [false, '/t/:tenantId/brands/:brandId/research/dossier/export'],
    ]);
    expect(LEGACY_REDIRECTS[1]?.source.endsWith('/launch/dossier/export')).toBe(true);
    expect(LEGACY_REDIRECTS.map((r) => r.permanent)).toEqual([true, true]);
  });

  it('matches only UUID tenant and brand segments', () => {
    const [dossier, exportRedirect] = LEGACY_REDIRECTS.map((r) => toRegExp(r.source));
    expect(dossier?.test(`/t/${TENANT}/brands/${BRAND}/launch/dossier`)).toBe(true);
    expect(exportRedirect?.test(`/t/${TENANT}/brands/${BRAND}/launch/dossier/export`)).toBe(true);
    for (const path of [
      `/t/evil.example/brands/${BRAND}/launch/dossier`,
      `/t/${TENANT}/brands/..%2F..%2Fevil/launch/dossier`,
      `/t/${TENANT}/brands/${BRAND}x/launch/dossier`,
      `/t/${TENANT}/brands/${BRAND}/launch/dossier/other`,
    ]) {
      expect(dossier?.test(path)).toBe(false);
      expect(exportRedirect?.test(path)).toBe(false);
    }
  });

  it('keeps every destination on this site', () => {
    for (const redirect of LEGACY_REDIRECTS) {
      expect(redirect.destination.startsWith('/t/:tenantId/brands/:brandId/')).toBe(true);
    }
  });
});
