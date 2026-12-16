import {
  expectOk,
  type AppError,
  type Clock,
  type IdGenerator,
  type Result,
} from '@agency-os/kernel';
import { transition, type Actor, type ContentItem } from '../domain/content-item.js';
import {
  isAccountFailure,
  isPostingChannel,
  MAX_LATE_MS,
  planPost,
  retryDelayMs,
  SEND_LOST_MS,
  type PostingFailure,
  type PostPlan,
  type PreparedPost,
  type Publication,
} from '../domain/publishing.js';
import { persistMove, target } from './item-moves.js';
import type { ContentTransaction, ContentUnitOfWork, ItemRef } from './ports.js';
import type {
  ChannelPublisher,
  ChannelTokenReader,
  PostTarget,
  StoredChannelAccount,
} from './publishing-ports.js';

/** What one look at a due item came to. */
export type PostingOutcome =
  'published' | 'processing' | 'will_retry' | 'failed' | 'needs_check' | 'skipped';

export interface PostingRunner {
  /** The tenant's items to work on now, earliest first. */
  due(tenantId: ItemRef['tenantId'], limit: number): Promise<ItemRef[]>;
  /** Takes one item as far as it can go now. Safe to call again at any point. */
  advance(ref: ItemRef): Promise<PostingOutcome>;
}

const SYSTEM: Actor = { type: 'system', id: 'content-posting' };

interface Job {
  readonly item: ContentItem;
  readonly account: StoredChannelAccount;
  readonly plan: PostPlan;
  readonly publication: Publication;
}

/**
 * Posts approved items at their time (ADR 0053 §4). The order of writes is the guarantee: the
 * publication is committed as `sending` before the platform is asked to publish, and from there it
 * can only become published, go back after a refusal that published nothing, or wait for a person.
 */
export function createPostingRunner(deps: {
  readonly uow: ContentUnitOfWork;
  readonly tokens: ChannelTokenReader;
  readonly publisher: ChannelPublisher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly sleep: (ms: number) => Promise<void>;
  /** How often, and how many times, one look asks whether a video is processed. */
  readonly poll: { readonly everyMs: number; readonly times: number };
}): PostingRunner {
  const inTenant = <T>(ref: ItemRef, work: (tx: ContentTransaction) => Promise<T>) =>
    deps.uow.run({ tenantId: ref.tenantId }, work);

  async function stop(
    tx: ContentTransaction,
    item: ContentItem,
    publication: Publication,
    status: 'failed' | 'needs_check',
    error: string,
  ): Promise<PostingOutcome> {
    await tx.publishing.update({ ...publication, status, error });
    expectOk(
      await tx.effects.audit({
        occurredAt: deps.clock.now(),
        actor: SYSTEM,
        action: status === 'failed' ? 'content.post_failed' : 'content.post_needs_check',
        target: target(item),
        metadata: { brandId: item.brandId, publicationId: publication.id, error },
      }),
    );
    return status;
  }

  /** Opens (or picks up) the item's publication, or settles it without calling the platform. */
  const begin = (ref: ItemRef) =>
    inTenant(ref, async (tx): Promise<Job | PostingOutcome> => {
      const item = await tx.items.findForUpdate(ref.brandId, ref.itemId);
      if (item === undefined) return 'skipped';
      const now = deps.clock.now();
      const open = await tx.publishing.openForUpdate(item.id);
      if (open?.status === 'needs_check') return 'needs_check';
      if (open?.status === 'sending') {
        const lost = now.getTime() - (open.sentAt?.getTime() ?? 0) > SEND_LOST_MS;
        return lost ? stop(tx, item, open, 'needs_check', 'unknown_outcome') : 'processing';
      }
      const account = isPostingChannel(item.channel)
        ? await tx.publishing.account(ref.brandId, item.channel)
        : undefined;
      const { plannedAt } = item;
      if (
        item.status !== 'scheduled' ||
        plannedAt === null ||
        plannedAt > now ||
        account?.status !== 'active' ||
        account.autoPostSince === null ||
        account.autoPostSince > plannedAt ||
        (open?.retryAt != null && open.retryAt > now)
      ) {
        return 'skipped';
      }
      let publication = open;
      if (publication === undefined) {
        const last = await tx.publishing.latest(ref.brandId, item.id);
        // This time was tried already; another try needs a new time from a person.
        if (last?.plannedAt.getTime() === plannedAt.getTime()) return 'skipped';
        publication = {
          id: deps.ids.next<'PublicationId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          itemId: item.id,
          accountId: account.id,
          plannedAt,
          status: 'preparing',
          prepared: null,
          attempts: 0,
          retryAt: null,
          sentAt: null,
          externalId: null,
          liveUrl: null,
          error: null,
        };
        await tx.publishing.insert(publication);
      }
      if (now.getTime() - plannedAt.getTime() > MAX_LATE_MS) {
        return stop(tx, item, publication, 'failed', 'too_late');
      }
      const plan = planPost(item, await tx.media.ofItem(ref.brandId, item.id));
      if (!plan.ok) return stop(tx, item, publication, 'failed', plan.error);
      return { item, account, plan: plan.value, publication };
    });

  /**
   * Writes a change to the publication if it is still the open one in `from`; undefined when a
   * person (or another run) moved it meanwhile.
   */
  const whileIn = <T>(
    ref: ItemRef,
    job: Job,
    from: 'preparing' | 'sending',
    work: (tx: ContentTransaction, item: ContentItem, current: Publication) => Promise<T>,
  ): Promise<T | undefined> =>
    inTenant(ref, async (tx) => {
      const item = await tx.items.findForUpdate(ref.brandId, ref.itemId);
      const open = await tx.publishing.openForUpdate(ref.itemId);
      const current = item !== undefined && open?.id === job.publication.id ? open : undefined;
      if (item === undefined || current?.status !== from) return undefined;
      return work(tx, item, current);
    });

  async function failed(
    ref: ItemRef,
    job: Job,
    from: 'preparing' | 'sending',
    failure: PostingFailure,
  ): Promise<PostingOutcome> {
    const outcome = await whileIn(ref, job, from, async (tx, item, current) => {
      if (isAccountFailure(failure.error)) {
        // Every post to this account would fail: it waits until a person connects it again.
        await tx.publishing.setAccountError(job.account.id, failure.error);
      } else if (failure.outcome !== 'retry') {
        const status = failure.outcome === 'unknown' ? 'needs_check' : 'failed';
        return stop(tx, item, current, status, failure.error);
      }
      const attempts = current.attempts + 1;
      await tx.publishing.update({
        ...current,
        status: 'preparing',
        // Uploads are made again unless the platform only asked for patience.
        prepared: failure.error === 'rate_limited' ? current.prepared : null,
        attempts,
        retryAt: new Date(deps.clock.now().getTime() + retryDelayMs(attempts)),
        sentAt: null,
        error: failure.error,
      });
      return 'will_retry' as const;
    });
    return outcome ?? 'skipped';
  }

  async function openToken(job: Job): Promise<Result<PostTarget['token'], AppError>> {
    return deps.tokens.reveal(job.account, `post ${job.publication.id}`);
  }

  async function ready(
    to: PostTarget,
    prepared: PreparedPost,
  ): Promise<Result<boolean, PostingFailure>> {
    let state = await deps.publisher.isReady(to, prepared);
    for (let asked = 1; state.ok && !state.value && asked < deps.poll.times; asked += 1) {
      await deps.sleep(deps.poll.everyMs);
      state = await deps.publisher.isReady(to, prepared);
    }
    return state;
  }

  return {
    due: (tenantId, limit) =>
      deps.uow.run({ tenantId }, async (tx) =>
        (await tx.publishing.due(deps.clock.now(), limit)).map((item) => ({ tenantId, ...item })),
      ),

    async advance(ref) {
      const job = await begin(ref);
      if (typeof job === 'string') return job;
      const token = await openToken(job);
      if (!token.ok) {
        const configured = token.error.code !== 'CONFIG_INVALID';
        return failed(ref, job, 'preparing', {
          outcome: 'retry',
          error: configured ? 'token_refused' : 'not_configured',
        });
      }
      const to: PostTarget = {
        channel: job.plan.channel,
        externalId: job.account.externalId,
        token: token.value,
      };

      let prepared = job.publication.prepared;
      if (prepared === null) {
        const made = await deps.publisher.prepare(to, job.plan);
        if (!made.ok) return failed(ref, job, 'preparing', made.error);
        prepared = made.value;
        const saved = await whileIn(ref, job, 'preparing', async (tx, _item, current) => {
          await tx.publishing.update({ ...current, prepared: made.value, error: null });
          return true;
        });
        if (saved === undefined) return 'skipped';
      }
      const state = await ready(to, prepared);
      if (!state.ok) return failed(ref, job, 'preparing', state.error);
      if (!state.value) return 'processing';

      // The point of no return is committed first. A person may have called the post back since.
      const sending = await whileIn(ref, job, 'preparing', async (tx, item, current) => {
        const account = await tx.publishing.account(ref.brandId, job.account.channel);
        const agreed =
          account?.id === job.account.id &&
          account.externalId === job.account.externalId &&
          account.autoPostSince !== null &&
          item.plannedAt?.getTime() === current.plannedAt.getTime();
        if (!agreed) return undefined;
        await tx.publishing.update({ ...current, status: 'sending', sentAt: deps.clock.now() });
        return true;
      });
      if (sending === undefined) return 'skipped';

      const sent = await deps.publisher.send(to, job.plan, prepared);
      if (!sent.ok) return failed(ref, job, 'sending', sent.error);
      const link = await deps.publisher.link(to, job.plan, sent.value);
      const outcome = await whileIn(ref, job, 'sending', async (tx, item, current) => {
        const posted: Publication = { ...current, externalId: sent.value, error: null };
        if (!link.ok) return stop(tx, item, posted, 'needs_check', link.error);
        const now = deps.clock.now();
        const command = { action: 'publish', liveUrl: link.value, publishedAt: now } as const;
        const moved = transition(item, command, now);
        /* v8 ignore next 2 -- only a scheduled item is sent, and nobody can move it meanwhile. */
        if (!moved.ok) return stop(tx, item, posted, 'needs_check', 'no_link');
        await tx.publishing.update({ ...posted, status: 'published', liveUrl: link.value });
        await persistMove(tx, item, moved.value, command, SYSTEM, now);
        return 'published' as const;
      });
      /* v8 ignore next -- a publication in `sending` is only moved by its own run. */
      return outcome ?? 'skipped';
    },
  };
}
