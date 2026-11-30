import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 90,
  testTimeoutMs: 30_000,
  globalSetup: ['./test/global-setup.ts'],
  coverageExclude: ['src/main.ts'],
});
