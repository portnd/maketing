import type { TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createGrowthActivities } from './growth-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const NEXT = '00000000-0000-7000-8000-000000000002';

function activities() {
  const growth = {
    listTrendScanTenants: vi.fn(() =>
      Promise.resolve({ tenantIds: [TENANT as TenantId], next: NEXT as TenantId }),
    ),
    scanTenant: vi.fn(() =>
      Promise.resolve({ brands: 1, rising: 2, observed: 3, stateChanges: 1 }),
    ),
    listRecheckTenants: vi.fn(() => Promise.resolve({ tenantIds: [TENANT as TenantId] })),
    recheckTenant: vi.fn(() => Promise.resolve({ checked: 2, confirmed: 1, stale: 1 })),
  };
  return { growth, activities: createGrowthActivities({ growth }) };
}

describe('growth activities', () => {
  it('pages through the tenants for each job', async () => {
    const { growth, activities: run } = activities();
    expect(await run.listTrendScanTenants({})).toEqual({ tenantIds: [TENANT], next: NEXT });
    expect(growth.listTrendScanTenants).toHaveBeenLastCalledWith(undefined);
    await run.listTrendScanTenants({ after: NEXT });
    expect(growth.listTrendScanTenants).toHaveBeenLastCalledWith(NEXT);
    expect(await run.listLessonRecheckTenants({ after: TENANT })).toEqual({ tenantIds: [TENANT] });
    expect(growth.listRecheckTenants).toHaveBeenLastCalledWith(TENANT);
  });

  it('runs one tenant per activity', async () => {
    const { growth, activities: run } = activities();
    expect(await run.scanTenantTrends({ tenantId: TENANT })).toMatchObject({ rising: 2 });
    expect(growth.scanTenant).toHaveBeenCalledWith(TENANT);
    expect(await run.recheckTenantLessons({ tenantId: TENANT })).toMatchObject({ stale: 1 });
    expect(growth.recheckTenant).toHaveBeenCalledWith(TENANT);
  });

  it.each([
    ['a bad tenant id', () => activities().activities.scanTenantTrends({ tenantId: 'x' })],
    ['a bad page marker', () => activities().activities.listLessonRecheckTenants({ after: 'x' })],
  ])('fails without retry on %s', async (_case, run) => {
    const failure = await run().then(
      () => undefined,
      (error: unknown) => error as ApplicationFailure,
    );
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });
});
