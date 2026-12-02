import type { AnomalyService } from '@agency-os/analytics';
import type { TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createReportingActivities } from './reporting-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const NEXT = '00000000-0000-7000-8000-000000000002';

function activitiesWith(overrides: Partial<AnomalyService> = {}) {
  const scanTenant = vi.fn(() => Promise.resolve({ series: 3, detected: 1, recorded: 1 }));
  const anomalies: AnomalyService = {
    listScanTenants: vi.fn(() => Promise.resolve({ tenantIds: [TENANT as TenantId] })),
    scanTenant,
    listAnomalies: vi.fn(),
    acknowledge: vi.fn(),
    ...overrides,
  };
  return { activities: createReportingActivities({ anomalies }), scanTenant };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('reporting activities', () => {
  it('pages through the tenants to scan', async () => {
    const listScanTenants = vi.fn(() =>
      Promise.resolve({ tenantIds: [TENANT as TenantId], next: NEXT as TenantId }),
    );
    const { activities } = activitiesWith({ listScanTenants });
    expect(await activities.listAnomalyScanTenants({})).toEqual({
      tenantIds: [TENANT],
      next: NEXT,
    });
    expect(listScanTenants).toHaveBeenLastCalledWith(undefined);
    await activities.listAnomalyScanTenants({ after: NEXT.toUpperCase() });
    expect(listScanTenants).toHaveBeenLastCalledWith(NEXT);
  });

  it('returns the last page without a next marker', async () => {
    const { activities } = activitiesWith();
    expect(await activities.listAnomalyScanTenants({})).toEqual({ tenantIds: [TENANT] });
  });

  it('scans one tenant for the run', async () => {
    const { activities, scanTenant } = activitiesWith();
    expect(await activities.scanTenantAnomalies({ tenantId: TENANT, workflowId: 'wf' })).toEqual({
      series: 3,
      detected: 1,
      recorded: 1,
    });
    expect(scanTenant).toHaveBeenCalledWith(TENANT, 'wf');
  });

  it.each([
    [
      'a bad tenant id',
      () => activitiesWith().activities.scanTenantAnomalies({ tenantId: 'x', workflowId: 'wf' }),
    ],
    [
      'an empty workflow id',
      () => activitiesWith().activities.scanTenantAnomalies({ tenantId: TENANT, workflowId: '' }),
    ],
    [
      'an over-long workflow id',
      () =>
        activitiesWith().activities.scanTenantAnomalies({
          tenantId: TENANT,
          workflowId: 'w'.repeat(201),
        }),
    ],
    ['a bad page marker', () => activitiesWith().activities.listAnomalyScanTenants({ after: 'x' })],
  ])('fails without retry on %s', async (_case, run) => {
    const failure = await failureOf(run());
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });
});
