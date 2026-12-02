import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 95,
  testTimeoutMs: 60_000,
  globalSetup: ['./test/global-setup.ts'],
});
