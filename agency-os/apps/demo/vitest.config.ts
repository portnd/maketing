import { packageTestConfig } from '../../vitest.shared.ts';

// The demo runner (scripts/) is exercised by running it; src/ holds the tested pieces.
export default packageTestConfig({ coverage: 95 });
