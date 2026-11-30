import { defineConfig, type ViteUserConfig } from 'vitest/config';

/** Resolve workspace packages to their TypeScript sources so tests never depend on a prior build. */
const SOURCE_CONDITIONS = ['@agency-os/source', 'node'];

export interface PackageTestOptions {
  /** Minimum coverage (%) for lines, branches, functions and statements. ENGINEERING_STANDARDS §6. */
  readonly coverage: 85 | 90 | 95;
  /** Files whose default export runs once per test run (e.g. start a Postgres container). */
  readonly globalSetup?: readonly string[];
  readonly testTimeoutMs?: number;
  /** Extra source globs excluded from coverage (generated code, process entry points). */
  readonly coverageExclude?: readonly string[];
}

export function packageTestConfig(options: PackageTestOptions): ViteUserConfig {
  return defineConfig({
    resolve: { conditions: SOURCE_CONDITIONS },
    // Workspace packages are inlined (not externalized), so only these conditions are needed;
    // third-party CommonJS deps keep Node's native resolution. `__vitest__` is the
    // environment that runs globalSetup files in the main process.
    ssr: { resolve: { conditions: SOURCE_CONDITIONS } },
    environments: {
      ssr: { resolve: { conditions: SOURCE_CONDITIONS } },
      __vitest__: { resolve: { conditions: SOURCE_CONDITIONS } },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
      globalSetup: options.globalSetup ? [...options.globalSetup] : [],
      testTimeout: options.testTimeoutMs ?? 10_000,
      hookTimeout: 120_000,
      restoreMocks: true,
      unstubEnvs: true,
      sequence: { shuffle: true },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts'],
        exclude: [
          'src/**/*.test.ts',
          'src/**/index.ts',
          'src/**/*.d.ts',
          ...(options.coverageExclude ?? []),
        ],
        reporter: ['text-summary', 'lcov'],
        thresholds: {
          lines: options.coverage,
          branches: options.coverage,
          functions: options.coverage,
          statements: options.coverage,
        },
      },
    },
  });
}
