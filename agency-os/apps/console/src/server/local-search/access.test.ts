import { describe, expect, it } from 'vitest';
import { localSearchAccess } from './access';

describe('localSearchAccess', () => {
  it('offers writing and approving only to the roles the API grants them', () => {
    expect(localSearchAccess({ permissions: ['local_search.read'] })).toEqual({
      write: false,
      approve: false,
    });
    expect(localSearchAccess({ permissions: ['local_search.read', 'local_search.write'] })).toEqual(
      { write: true, approve: false },
    );
    expect(
      localSearchAccess({ permissions: ['local_search.read', 'local_search.approve'] }),
    ).toEqual({ write: false, approve: true });
  });
});
