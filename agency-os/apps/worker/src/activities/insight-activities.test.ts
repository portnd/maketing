import type { TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createInsightActivities } from './insight-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const NEXT = '00000000-0000-7000-8000-000000000002';

function activities() {
  const insight = {
    listRecheckTenants: vi.fn((after?: TenantId) =>
      Promise.resolve(
        after === undefined
          ? { tenantIds: [TENANT as TenantId], next: NEXT as TenantId }
          : { tenantIds: [NEXT as TenantId] },
      ),
    ),
    recheckTenant: vi.fn(() => Promise.resolve({ checked: 2, stale: 1 })),
  };
  return { insight, activities: createInsightActivities({ insight }) };
}

describe('insight activities', () => {
  it('pages through tenants with confirmed personas', async () => {
    const { insight, activities: run } = activities();
    expect(await run.listPersonaRecheckTenants({})).toEqual({ tenantIds: [TENANT], next: NEXT });
    expect(insight.listRecheckTenants).toHaveBeenLastCalledWith(undefined);
    expect(await run.listPersonaRecheckTenants({ after: NEXT })).toEqual({ tenantIds: [NEXT] });
    expect(insight.listRecheckTenants).toHaveBeenLastCalledWith(NEXT);
  });

  it('re-checks one tenant per activity', async () => {
    const { insight, activities: run } = activities();
    expect(await run.recheckTenantPersonas({ tenantId: TENANT })).toEqual({
      checked: 2,
      stale: 1,
    });
    expect(insight.recheckTenant).toHaveBeenCalledWith(TENANT);
  });

  it.each([
    ['a bad tenant id', () => activities().activities.recheckTenantPersonas({ tenantId: 'x' })],
    ['a bad page marker', () => activities().activities.listPersonaRecheckTenants({ after: 'x' })],
  ])('fails without retry on %s', async (_case, run) => {
    const failure = await run().then(
      () => undefined,
      (error: unknown) => error as ApplicationFailure,
    );
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });
});
