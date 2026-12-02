// Unit tests only (no database) for mutation testing: the domain and the pure crypto
// (envelope, keys). The PostgreSQL adapter is covered by test/. Self-contained because
// Stryker runs it from a sandbox copy of this package.
import { defineConfig } from 'vitest/config';

const conditions = ['@agency-os/source', 'node'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  environments: { ssr: { resolve: { conditions } }, __vitest__: { resolve: { conditions } } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
