import type { PostingRunner } from '@agency-os/content';
import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  createContentPostingActivities,
  POSTING_TENANT_PAGE,
  POSTS_PER_TENANT,
} from './content-posting-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
const POST = {
  tenantId: TENANT,
  brandId: '00000000-0000-7000-8000-0000000000b1',
  itemId: '00000000-0000-7000-8000-0000000000c1',
};

function setup(tenants: TenantId[] = [TENANT]) {
  const runner = {
    due: vi.fn(() => Promise.resolve([POST])),
    advance: vi.fn(() => Promise.resolve('published' as const)),
  };
  const withAutoPosting = vi.fn(() => Promise.resolve(tenants));
  const run = createContentPostingActivities({
    runner: runner as unknown as PostingRunner,
    tenants: { withAutoPosting },
  });
  return { runner, withAutoPosting, run };
}

describe('content posting activities', () => {
  it('lists tenants page by page', async () => {
    const { run, withAutoPosting } = setup();
    expect(await run.listPostingTenants({})).toEqual({ tenantIds: [TENANT] });
    expect(withAutoPosting).toHaveBeenLastCalledWith({ limit: POSTING_TENANT_PAGE });
    await run.listPostingTenants({ after: TENANT });
    expect(withAutoPosting).toHaveBeenLastCalledWith({
      after: TENANT,
      limit: POSTING_TENANT_PAGE,
    });
    const full = setup(Array.from({ length: POSTING_TENANT_PAGE }, () => TENANT));
    expect(await full.run.listPostingTenants({})).toMatchObject({ next: TENANT });
  });

  it('lists the due posts of a tenant and takes one on', async () => {
    const { run, runner } = setup();
    expect(await run.listDuePosts({ tenantId: TENANT })).toEqual([POST]);
    expect(runner.due).toHaveBeenCalledWith(TENANT, POSTS_PER_TENANT);
    expect(await run.postContentItem(POST)).toBe('published');
    expect(runner.advance).toHaveBeenCalledWith(POST);
  });

  it('refuses ids that are not ids', async () => {
    const { run, runner } = setup();
    const failure = { type: 'VALIDATION_FAILED', nonRetryable: true };
    await expect(run.listDuePosts({ tenantId: 'x' })).rejects.toMatchObject(failure);
    await expect(run.postContentItem({ ...POST, itemId: 'x' })).rejects.toMatchObject(failure);
    expect(runner.advance).not.toHaveBeenCalled();
  });

  it('lists nothing where the worker cannot post, so nothing fails', async () => {
    const withAutoPosting = vi.fn(() => Promise.resolve([TENANT]));
    const run = createContentPostingActivities({ runner: undefined, tenants: { withAutoPosting } });
    expect(await run.listPostingTenants({})).toEqual({ tenantIds: [] });
    expect(await run.listDuePosts({ tenantId: TENANT })).toEqual([]);
    expect(await run.postContentItem(POST)).toBe('skipped');
    expect(withAutoPosting).not.toHaveBeenCalled();
  });
});
