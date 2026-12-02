import react from '@vitejs/plugin-react';
import { mergeConfig } from 'vitest/config';
import { packageTestConfig } from '../../vitest.shared.ts';

export default mergeConfig(
  packageTestConfig({
    coverage: 90,
    testTimeoutMs: 30_000,
    coverageExclude: [
      // Next.js routes, layouts and the proxy are wiring; Playwright covers them end to end.
      'src/app/**',
      'src/proxy.ts',
      // Generated from apps/api/openapi.json.
      'src/server/api/schema.ts',
      // Next.js request glue (cookies, redirects); Playwright covers it end to end.
      'src/server/request.ts',
      'src/server/auth/respond.ts',
    ],
  }),
  {
    plugins: [react()],
    test: {
      include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
      setupFiles: ['test/setup.ts'],
      coverage: { include: ['src/**/*.{ts,tsx}'], exclude: ['src/**/*.test.{ts,tsx}'] },
    },
  },
);
