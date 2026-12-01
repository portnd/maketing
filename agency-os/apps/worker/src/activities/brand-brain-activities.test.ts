import type { BrandBrainService } from '@agency-os/brand-brain';
import { AppError, err, ok } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createBrandBrainActivities } from './brand-brain-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const DOCUMENT = '00000000-0000-7000-8000-0000000000d1';

function activitiesWith(
  embed: Awaited<ReturnType<BrandBrainService['embedDocument']>>,
  fail: Awaited<ReturnType<BrandBrainService['failDocument']>> = ok('failed'),
) {
  const embedDocument = vi.fn(() => Promise.resolve(embed));
  const failDocument = vi.fn(() => Promise.resolve(fail));
  const brandBrain = { embedDocument, failDocument } as unknown as BrandBrainService;
  return { activities: createBrandBrainActivities({ brandBrain }), embedDocument, failDocument };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('embedBrandDocument activity', () => {
  it('returns the status the service reports', async () => {
    const { activities, embedDocument } = activitiesWith(ok('embedded'));
    await expect(
      activities.embedBrandDocument({ tenantId: TENANT, documentId: DOCUMENT }),
    ).resolves.toBe('embedded');
    expect(embedDocument).toHaveBeenCalledWith({ tenantId: TENANT, documentId: DOCUMENT });
  });

  it.each([
    [{ tenantId: 'nope', documentId: DOCUMENT }],
    [{ tenantId: TENANT, documentId: 'nope' }],
  ])('fails without retry on invalid input %#', async (input) => {
    const { activities, embedDocument } = activitiesWith(ok('embedded'));
    const failure = await failureOf(activities.embedBrandDocument(input));
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ nonRetryable: true, type: 'VALIDATION_FAILED' });
    expect(embedDocument).not.toHaveBeenCalled();
  });

  it.each(['DEPENDENCY_UNAVAILABLE', 'RATE_LIMITED', 'MODEL_OUTPUT_INVALID'] as const)(
    'lets Temporal retry %s',
    async (code) => {
      const { activities } = activitiesWith(err(new AppError(code, 'transient')));
      const failure = await failureOf(
        activities.embedBrandDocument({ tenantId: TENANT, documentId: DOCUMENT }),
      );
      expect(failure).toMatchObject({ nonRetryable: false, type: code });
    },
  );

  it('reports an erased document instead of failing', async () => {
    const { activities } = activitiesWith(err(new AppError('NOT_FOUND', 'Document not found')));
    await expect(
      activities.embedBrandDocument({ tenantId: TENANT, documentId: DOCUMENT }),
    ).resolves.toBe('erased');
  });

  it.each(['BUDGET_EXCEEDED', 'CONFIG_INVALID', 'INTERNAL'] as const)(
    'does not retry %s',
    async (code) => {
      const { activities } = activitiesWith(err(new AppError(code, 'permanent')));
      const failure = await failureOf(
        activities.embedBrandDocument({ tenantId: TENANT, documentId: DOCUMENT }),
      );
      expect(failure).toMatchObject({ nonRetryable: true, type: code });
    },
  );
});

describe('failBrandDocument activity', () => {
  it('records the reason and returns the resulting status', async () => {
    const { activities, failDocument } = activitiesWith(ok('embedded'));
    await expect(
      activities.failBrandDocument({
        tenantId: TENANT,
        documentId: DOCUMENT,
        reason: 'BUDGET_EXCEEDED',
      }),
    ).resolves.toBe('failed');
    expect(failDocument).toHaveBeenCalledWith({
      tenantId: TENANT,
      documentId: DOCUMENT,
      reason: 'BUDGET_EXCEEDED',
    });
  });

  it('surfaces service errors as failures', async () => {
    const { activities } = activitiesWith(ok('embedded'), err(new AppError('INTERNAL', 'bug')));
    const failure = await failureOf(
      activities.failBrandDocument({ tenantId: TENANT, documentId: DOCUMENT, reason: 'x' }),
    );
    expect(failure).toMatchObject({ nonRetryable: true, type: 'INTERNAL' });
  });

  it('reports a document erased before it could be marked failed', async () => {
    const { activities } = activitiesWith(ok('embedded'), err(new AppError('NOT_FOUND', 'gone')));
    await expect(
      activities.failBrandDocument({ tenantId: TENANT, documentId: DOCUMENT, reason: 'x' }),
    ).resolves.toBe('erased');
  });
});
