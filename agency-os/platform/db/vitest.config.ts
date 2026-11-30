import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 90,
  testTimeoutMs: 30_000,
  globalSetup: ['./src/testing/global-setup.ts'],
  coverageExclude: ['src/generated/**', 'src/testing/**', 'src/cli/migrate-main.ts'],
});
