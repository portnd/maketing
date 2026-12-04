import { describe, expect, it } from 'vitest';
import { researchAccess } from './access';

describe('researchAccess', () => {
  it('offers recording to research.write and the gate to research.manage', () => {
    expect(
      researchAccess({ permissions: ['research.read', 'research.write', 'research.manage'] }),
    ).toEqual({ write: true, manage: true });
    expect(researchAccess({ permissions: ['research.read', 'research.write'] })).toEqual({
      write: true,
      manage: false,
    });
    expect(researchAccess({ permissions: ['research.read', 'web.launch.manage'] })).toEqual({
      write: false,
      manage: false,
    });
  });
});
