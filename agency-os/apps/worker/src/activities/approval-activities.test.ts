import type { ApprovalsService } from '@agency-os/approvals';
import { AppError, err, ok } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createApprovalActivities } from './approval-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const APPROVAL = '00000000-0000-7000-8000-0000000000a1';

function service(result: Awaited<ReturnType<ApprovalsService['expire']>>) {
  const expire = vi.fn(() => Promise.resolve(result));
  const approvals = { expire } as unknown as ApprovalsService;
  return { activities: createApprovalActivities({ approvals }), expire };
}

describe('expireApproval activity', () => {
  it('returns the status the database reports', async () => {
    const { activities, expire } = service(ok('expired'));
    await expect(
      activities.expireApproval({ tenantId: TENANT, approvalId: APPROVAL }),
    ).resolves.toBe('expired');
    expect(expire).toHaveBeenCalledWith({ tenantId: TENANT, approvalId: APPROVAL });
  });

  it.each([
    [{ tenantId: 'nope', approvalId: APPROVAL }],
    [{ tenantId: TENANT, approvalId: 'nope' }],
  ])('fails without retry on invalid input %#', async (input) => {
    const { activities, expire } = service(ok('expired'));
    const failure = await activities.expireApproval(input).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect((failure as ApplicationFailure).nonRetryable).toBe(true);
    expect(expire).not.toHaveBeenCalled();
  });

  it('fails without retry when the request does not exist', async () => {
    const { activities } = service(err(new AppError('NOT_FOUND', 'missing')));
    const failure = await activities
      .expireApproval({ tenantId: TENANT, approvalId: APPROVAL })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect((failure as ApplicationFailure).type).toBe('NotFound');
    expect((failure as ApplicationFailure).nonRetryable).toBe(true);
  });

  it('lets Temporal retry any other failure', async () => {
    const { activities } = service(err(new AppError('DEPENDENCY_UNAVAILABLE', 'db down')));
    await expect(
      activities.expireApproval({ tenantId: TENANT, approvalId: APPROVAL }),
    ).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
