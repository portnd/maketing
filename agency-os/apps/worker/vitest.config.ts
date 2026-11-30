import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 90,
  testTimeoutMs: 60_000,
  globalSetup: ['./test/global-setup.ts'],
  coverageExclude: [
    'src/main.ts',
    'src/build/**',
    // Workflow code runs inside Temporal's V8 sandbox, where coverage cannot be
    // collected; it is exercised end to end (and replay-tested) in test/.
    'src/workflows/**',
  ],
});
