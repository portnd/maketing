import type { PostingOutcome, PostingRunner, PostingTenantDirectory } from '@agency-os/content';
import { parseId, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface PostingTenantPage {
  readonly tenantIds: readonly string[];
  readonly next?: string;
}

export interface PostingItemInput {
  readonly tenantId: string;
  readonly brandId: string;
  readonly itemId: string;
}

export interface ContentPostingActivities {
  listPostingTenants(input: { readonly after?: string }): Promise<PostingTenantPage>;
  listDuePosts(input: { readonly tenantId: string }): Promise<readonly PostingItemInput[]>;
  postContentItem(input: PostingItemInput): Promise<PostingOutcome>;
}

/** Tenants listed per page. */
export const POSTING_TENANT_PAGE = 200;
/** Posts one tenant gets per run; the rest are picked up five minutes later. */
export const POSTS_PER_TENANT = 20;

function idOf<Name extends string>(name: Name, value: string) {
  const parsed = parseId(name, value);
  if (!parsed.ok) {
    throw ApplicationFailure.nonRetryable('Invalid content posting input', 'VALIDATION_FAILED');
  }
  return parsed.value;
}

/**
 * Posting approved items at their time (ADR 0053 §4). `runner` is undefined where the worker has
 * no media folder or no vault key: then nothing is listed, so posts wait instead of failing.
 */
export function createContentPostingActivities(deps: {
  readonly runner: PostingRunner | undefined;
  readonly tenants: PostingTenantDirectory;
}): ContentPostingActivities {
  const { runner, tenants } = deps;
  return {
    async listPostingTenants({ after }) {
      if (runner === undefined) return { tenantIds: [] };
      const tenantIds: TenantId[] = await tenants.withAutoPosting({
        ...(after !== undefined && { after: idOf('TenantId', after) }),
        limit: POSTING_TENANT_PAGE,
      });
      const last = tenantIds.at(-1);
      return tenantIds.length >= POSTING_TENANT_PAGE && last !== undefined
        ? { tenantIds, next: last }
        : { tenantIds };
    },

    async listDuePosts({ tenantId }) {
      return runner === undefined
        ? []
        : await runner.due(idOf('TenantId', tenantId), POSTS_PER_TENANT);
    },

    async postContentItem(input) {
      if (runner === undefined) return 'skipped';
      return runner.advance({
        tenantId: idOf('TenantId', input.tenantId),
        brandId: idOf('BrandId', input.brandId),
        itemId: idOf('ContentItemId', input.itemId),
      });
    },
  };
}
