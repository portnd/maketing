import type { ProfileExtractionRunner } from '@agency-os/brand-brain';
import { AppError, err, ok } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createProfileExtractionActivities } from './profile-extraction-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const EXTRACTION = '00000000-0000-7000-8000-0000000000e1';

function activitiesWith(
  run: Awaited<ReturnType<ProfileExtractionRunner['run']>>,
  fail: Awaited<ReturnType<ProfileExtractionRunner['fail']>> = ok('failed'),
) {
  const runner = {
    run: vi.fn(() => Promise.resolve(run)),
    fail: vi.fn(() => Promise.resolve(fail)),
  };
  return { activities: createProfileExtractionActivities({ runner }), runner };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('runProfileExtraction activity', () => {
  it('returns the outcome the runner reports, with parsed ids', async () => {
    const { activities, runner } = activitiesWith(ok('succeeded'));
    await expect(
      activities.runProfileExtraction({ tenantId: TENANT, extractionId: EXTRACTION }),
    ).resolves.toBe('succeeded');
    expect(runner.run).toHaveBeenCalledWith({ tenantId: TENANT, extractionId: EXTRACTION });
  });

  it.each([
    [{ tenantId: 'nope', extractionId: EXTRACTION }],
    [{ tenantId: TENANT, extractionId: 'nope' }],
  ])('fails without retry on invalid input %#', async (input) => {
    const { activities, runner } = activitiesWith(ok('succeeded'));
    const failure = await failureOf(activities.runProfileExtraction(input));
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ nonRetryable: true, type: 'VALIDATION_FAILED' });
    expect(runner.run).not.toHaveBeenCalled();
  });

  it.each(['DEPENDENCY_UNAVAILABLE', 'RATE_LIMITED', 'MODEL_OUTPUT_INVALID'] as const)(
    'lets Temporal retry %s',
    async (code) => {
      const { activities } = activitiesWith(err(new AppError(code, 'transient')));
      const failure = await failureOf(
        activities.runProfileExtraction({ tenantId: TENANT, extractionId: EXTRACTION }),
      );
      expect(failure).toMatchObject({ nonRetryable: false, type: code });
    },
  );

  it.each(['BUDGET_EXCEEDED', 'CONFIG_INVALID', 'MODEL_REFUSED', 'NOT_FOUND', 'INTERNAL'] as const)(
    'does not retry %s',
    async (code) => {
      const { activities } = activitiesWith(err(new AppError(code, 'permanent')));
      const failure = await failureOf(
        activities.runProfileExtraction({ tenantId: TENANT, extractionId: EXTRACTION }),
      );
      expect(failure).toMatchObject({ nonRetryable: true, type: code });
    },
  );
});

describe('failProfileExtraction activity', () => {
  it('passes the reason on and returns the resulting status', async () => {
    const { activities, runner } = activitiesWith(ok('succeeded'));
    await expect(
      activities.failProfileExtraction({
        tenantId: TENANT,
        extractionId: EXTRACTION,
        reason: 'extraction_failed: BUDGET_EXCEEDED',
      }),
    ).resolves.toBe('failed');
    expect(runner.fail).toHaveBeenCalledWith({
      tenantId: TENANT,
      extractionId: EXTRACTION,
      reason: 'extraction_failed: BUDGET_EXCEEDED',
    });
  });

  it('surfaces runner errors as failures', async () => {
    const { activities } = activitiesWith(ok('succeeded'), err(new AppError('INTERNAL', 'bug')));
    const failure = await failureOf(
      activities.failProfileExtraction({ tenantId: TENANT, extractionId: EXTRACTION, reason: 'x' }),
    );
    expect(failure).toMatchObject({ nonRetryable: true, type: 'INTERNAL' });
  });
});
