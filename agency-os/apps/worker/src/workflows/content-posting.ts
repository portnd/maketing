// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow', '@temporalio/common' and types.
import type { PostingOutcome } from '@agency-os/content';
import { ActivityFailure } from '@temporalio/common';
import { proxyActivities } from '@temporalio/workflow';
import type { ContentPostingActivities } from '../activities/content-posting-activities.js';
import { forEachTenant, type GrowthRunOutcome } from './growth.js';

const { listPostingTenants, listDuePosts } = proxyActivities<ContentPostingActivities>({
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '1 second', maximumInterval: '30 seconds', maximumAttempts: 5 },
});

const { postContentItem } = proxyActivities<ContentPostingActivities>({
  // An upload of one video and the platform's processing of it.
  startToCloseTimeout: '20 minutes',
  // Never retried here: the publication's own state decides what the next run may do.
  retry: { maximumAttempts: 1 },
});

export interface PostingRunOutcome extends GrowthRunOutcome {
  /** How many posts ended each way; `crashed` ones are looked at again by the next run. */
  readonly posts: Readonly<Partial<Record<PostingOutcome | 'crashed', number>>>;
}

/**
 * Started every 5 minutes by its schedule (ADR 0053 §4): takes every due post as far as it can go.
 * Posts of one tenant go out one after another, and one that fails never stops the others.
 */
export async function contentPostingDue(): Promise<PostingRunOutcome> {
  const posts: Partial<Record<PostingOutcome | 'crashed', number>> = {};
  const outcome = await forEachTenant(listPostingTenants, async (tenantId) => {
    for (const item of await listDuePosts({ tenantId })) {
      let result: PostingOutcome | 'crashed';
      try {
        result = await postContentItem(item);
      } catch (error) {
        if (!(error instanceof ActivityFailure)) throw error;
        result = 'crashed';
      }
      posts[result] = (posts[result] ?? 0) + 1;
    }
  });
  return { ...outcome, posts };
}
