import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 95,
  testTimeoutMs: 30_000,
  globalSetup: ['./test/global-setup.ts'],
});
