/**
 * Console URLs that moved, as Next.js redirects (next.config.ts). Declared here rather than in route
 * handlers so no request value reaches a redirect: Next.js matches only these UUID-shaped paths,
 * keeps the query string and answers 308.
 */

/** A redirect in the shape `next.config.ts` returns from `redirects()`. */
export interface LegacyRedirect {
  readonly source: string;
  readonly destination: string;
  readonly permanent: true;
}

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const BRAND = `/t/:tenantId(${UUID})/brands/:brandId(${UUID})`;
const BRAND_DESTINATION = '/t/:tenantId/brands/:brandId';

/** The launch dossier moved to the brand research tab (ADR 0047); old links land there. */
export const LEGACY_REDIRECTS: readonly LegacyRedirect[] = [
  {
    source: `${BRAND}/launch/dossier`,
    destination: `${BRAND_DESTINATION}/research/dossier`,
    permanent: true,
  },
  {
    source: `${BRAND}/launch/dossier/export`,
    destination: `${BRAND_DESTINATION}/research/dossier/export`,
    permanent: true,
  },
];
