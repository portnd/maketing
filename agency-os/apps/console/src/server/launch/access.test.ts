import { describe, expect, it } from 'vitest';
import { launchAccess } from './access';

describe('launchAccess', () => {
  it('offers running the launch to web.launch.manage only', () => {
    expect(launchAccess({ permissions: ['web.launch.read', 'web.launch.manage'] })).toEqual({
      manage: true,
    });
    expect(launchAccess({ permissions: ['web.launch.read', 'research.manage'] })).toEqual({
      manage: false,
    });
  });
});
