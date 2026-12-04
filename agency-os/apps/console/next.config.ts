import path from 'node:path';
import type { NextConfig } from 'next';
import { LEGACY_REDIRECTS } from './src/server/legacy-redirects';

/**
 * Headers that do not depend on the request. The Content-Security-Policy needs a fresh nonce per
 * request, so `src/proxy.ts` sets it; HSTS is set by the edge proxy (Caddy).
 */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
];

const config: NextConfig = {
  output: 'standalone',
  // The monorepo root, so the standalone build traces workspace packages too.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    serverActions: {
      // A Brand Brain document may be up to 1,000,000 characters; Thai text is 3 bytes each.
      bodySizeLimit: '4mb',
    },
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: SECURITY_HEADERS }]);
  },
  redirects() {
    return Promise.resolve([...LEGACY_REDIRECTS]);
  },
};

export default config;
