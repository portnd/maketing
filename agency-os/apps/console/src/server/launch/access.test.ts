import { describe, expect, it } from 'vitest';
import { canDecide, launchAccess } from './access';

describe('launchAccess', () => {
  it('offers running the launch to web.launch.manage and confirming personas to the client', () => {
    const strategist = launchAccess({ permissions: ['web.launch.read', 'web.launch.manage'] });
    expect(strategist).toEqual({ manage: true, approveClient: false });
    expect(canDecide(strategist, 'research_approved')).toBe(true);
    expect(canDecide(strategist, 'personas_confirmed')).toBe(false);
    const approver = launchAccess({
      permissions: ['web.launch.read', 'web.launch.approve_client'],
    });
    expect(approver).toEqual({ manage: false, approveClient: true });
    expect(canDecide(approver, 'personas_confirmed')).toBe(true);
    expect(canDecide(approver, 'research_approved')).toBe(false);
    expect(launchAccess({ permissions: ['web.launch.read'] })).toEqual({
      manage: false,
      approveClient: false,
    });
  });
});
