import type { ItemEmbeddingService } from '@agency-os/content';
import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import {
  createContentEmbeddingActivities,
  EMBEDDING_TENANT_PAGE,
} from './content-embedding-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const ITEM = '00000000-0000-7000-8000-0000000000a1';

function activities(overrides: Partial<ItemEmbeddingService> = {}, tenants: string[] = [TENANT]) {
  const mocks = {
    embedItem: vi.fn(() => Promise.resolve(ok('embedded' as const))),
    failItem: vi.fn(() => Promise.resolve(ok('failed' as const))),
    embedPending: vi.fn(() => Promise.resolve(ok({ embedded: 2, failed: 0 }))),
  };
  const embeddings: ItemEmbeddingService = { ...mocks, ...overrides };
  const withPublishedItems = vi.fn(() => Promise.resolve(tenants as TenantId[]));
  return {
    mocks,
    withPublishedItems,
    run: createContentEmbeddingActivities({
      embeddings,
      tenants: { withPublishedItems },
      batchSize: 25,
    }),
  };
}

async function failureOf(promise: Promise<unknown>): Promise<ApplicationFailure> {
  return promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error as ApplicationFailure,
  );
}

describe('content embedding activities', () => {
  it('embeds and fails items in their tenant, and reports items that are gone', async () => {
    const { mocks, run } = activities();
    expect(await run.embedContentItem({ tenantId: TENANT, itemId: ITEM })).toBe('embedded');
    expect(mocks.embedItem).toHaveBeenCalledWith({ tenantId: TENANT, itemId: ITEM });
    expect(
      await run.failContentItemEmbedding({ tenantId: TENANT, itemId: ITEM, reason: 'r' }),
    ).toBe('failed');
    expect(mocks.failItem).toHaveBeenCalledWith({
      tenantId: TENANT,
      itemId: ITEM,
      reason: 'r',
    });
    const gone = activities({
      embedItem: () => Promise.resolve(err(new AppError('NOT_FOUND', 'gone'))),
    });
    expect(await gone.run.embedContentItem({ tenantId: TENANT, itemId: ITEM })).toBe('erased');
  });

  it.each([
    ['DEPENDENCY_UNAVAILABLE', false],
    ['RATE_LIMITED', false],
    ['MODEL_OUTPUT_INVALID', false],
    ['CONFIG_INVALID', true],
    ['BUDGET_EXCEEDED', true],
    ['INTERNAL', true],
  ] as const)('maps %s to a failure (non-retryable: %s)', async (code, nonRetryable) => {
    const { run } = activities({
      embedItem: () => Promise.resolve(err(new AppError(code, 'x'))),
    });
    const failure = await failureOf(run.embedContentItem({ tenantId: TENANT, itemId: ITEM }));
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: code, nonRetryable });
  });

  it('pages tenants with published items and back-fills one tenant per activity', async () => {
    const { mocks, withPublishedItems, run } = activities();
    expect(await run.listEmbeddingTenants({})).toEqual({ tenantIds: [TENANT] });
    expect(withPublishedItems).toHaveBeenLastCalledWith({ limit: EMBEDDING_TENANT_PAGE });
    await run.listEmbeddingTenants({ after: TENANT });
    expect(withPublishedItems).toHaveBeenLastCalledWith({
      after: TENANT,
      limit: EMBEDDING_TENANT_PAGE,
    });
    const full = Array.from(
      { length: EMBEDDING_TENANT_PAGE },
      (_, index) => `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`,
    );
    expect(await activities({}, full).run.listEmbeddingTenants({})).toEqual({
      tenantIds: full,
      next: full.at(-1),
    });
    expect(await run.embedPendingContentItems({ tenantId: TENANT })).toEqual({
      embedded: 2,
      failed: 0,
    });
    expect(mocks.embedPending).toHaveBeenCalledWith(TENANT, 25);
    const broken = activities({
      embedPending: () => Promise.resolve(err(new AppError('INTERNAL', 'db'))),
    });
    expect(
      await failureOf(broken.run.embedPendingContentItems({ tenantId: TENANT })),
    ).toMatchObject({ type: 'INTERNAL', nonRetryable: true });
  });

  it.each([
    ['a bad tenant id', () => activities().run.embedContentItem({ tenantId: 'x', itemId: ITEM })],
    ['a bad item id', () => activities().run.embedContentItem({ tenantId: TENANT, itemId: 'x' })],
    ['a bad page marker', () => activities().run.listEmbeddingTenants({ after: 'x' })],
    ['a bad back-fill tenant', () => activities().run.embedPendingContentItems({ tenantId: 'x' })],
  ])('fails without retry on %s', async (_case, call) => {
    expect(await failureOf(call())).toMatchObject({
      type: 'VALIDATION_FAILED',
      nonRetryable: true,
    });
  });
});
