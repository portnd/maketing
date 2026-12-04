import { packageTestConfig } from '../../vitest.shared.ts';

export default packageTestConfig({
  coverage: 95,
  // The Keycloak contract test starts a real Keycloak (the dev image and realm).
  testTimeoutMs: 60_000,
  globalSetup: ['./test/global-setup.ts'],
});
