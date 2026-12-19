import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import { checkEditable, type Actor, type ContentItem } from '../domain/content-item.js';
import {
  createMediaReview,
  hasSound,
  mediaReviewStatus,
  type MediaReview,
  type MediaReviewId,
  type MediaReviewInput,
  type MediaReviewStatus,
} from '../domain/media-review.js';
import type { ContentTransaction, ContentUnitOfWork, ItemRef } from './ports.js';

export interface MediaReviewState {
  readonly status: MediaReviewStatus;
  /** Whether a person has to listen before the files can pass. */
  readonly hasSound: boolean;
  /** The newest review, also when it looked at other files than the item has now. */
  readonly latest?: MediaReview;
}

/** The taste and finish review of a post's files, before a person approves them (ADR 0054). */
export interface MediaReviewService {
  state(ref: ItemRef): Promise<Result<MediaReviewState, AppError>>;
  /**
   * Keeps a review of the files the item holds now. `CONFLICT` once the item is in review or
   * later, and `no_media` when it has no files.
   */
  record(
    command: ItemRef & { readonly actor: Actor; readonly review: MediaReviewInput },
  ): Promise<Result<MediaReviewState, AppError>>;
}

const audited = (tx: ContentTransaction, review: MediaReview) =>
  tx.effects.audit({
    occurredAt: review.createdAt,
    actor: review.createdBy,
    action: 'content.media_reviewed',
    target: { type: 'content_item', id: review.itemId },
    metadata: {
      itemId: review.itemId,
      brandId: review.brandId,
      reviewId: review.id,
      reviewer: review.reviewer,
      passed: review.passed,
      sound: review.sound,
      fixes: review.fixes.length,
    },
  });

/** A person of the team already listened to exactly these files and called the sound good. */
const heardByPerson = (
  assets: readonly { readonly id: string }[],
  latest:
    | { readonly assetIds: readonly string[]; readonly sound: string; readonly reviewer: string }
    | undefined,
) =>
  latest?.reviewer === 'person' &&
  latest.sound === 'good' &&
  latest.assetIds.length === assets.length &&
  latest.assetIds.every((id, index) => id === assets[index]?.id);

/**
 * Closes the one thing an agent cannot judge (ADR 0055): when only the sound is left, the person
 * who looks at the item in the team's review says that they heard it, and that is kept as their
 * own review. `CONFLICT` `sound_not_heard` when they do not.
 */
export async function settleSound(
  tx: ContentTransaction,
  item: ContentItem,
  listener: {
    readonly reviewId: MediaReviewId;
    readonly userId: UserId;
    readonly heard: boolean;
    readonly now: Date;
  },
): Promise<Result<void, AppError>> {
  const assets = await tx.media.ofItem(item.brandId, item.id);
  const latest = await tx.mediaReviews.latest(item.brandId, item.id);
  // With or without an agent's review before it (none is asked since 19 Dec 2026), any sound in
  // the files is heard by a person before the item moves on, unless one already heard these files.
  if (!hasSound(assets) || heardByPerson(assets, latest)) return ok(undefined);
  if (!listener.heard) {
    return err(
      new AppError('CONFLICT', 'Listen to the clip before passing it on', {
        details: { reason: 'sound_not_heard' },
      }),
    );
  }
  const created = createMediaReview(
    assets,
    { reviewer: 'person', sound: 'good', fixes: [] },
    {
      id: listener.reviewId,
      tenantId: item.tenantId,
      brandId: item.brandId,
      itemId: item.id,
      createdBy: { type: 'user', id: listener.userId },
      createdAt: listener.now,
    },
  );
  if (!created.ok) return created;
  await tx.mediaReviews.insert(created.value);
  expectOk(await audited(tx, created.value));
  return ok(undefined);
}

const notFound = () => new AppError('NOT_FOUND', 'Content item not found');

export function createMediaReviewService(deps: {
  readonly uow: ContentUnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): MediaReviewService {
  return {
    state: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const item = await tx.items.find(ref.brandId, ref.itemId);
        if (item === undefined) return err(notFound());
        const assets = await tx.media.ofItem(ref.brandId, item.id);
        const latest = await tx.mediaReviews.latest(ref.brandId, item.id);
        return ok({
          status: mediaReviewStatus(assets, latest),
          hasSound: hasSound(assets),
          ...(latest !== undefined && { latest }),
        });
      }),

    record: (command) =>
      deps.uow.run(
        { tenantId: command.tenantId },
        async (tx): Promise<Result<MediaReviewState, AppError>> => {
          // Locked, so the files cannot change between the look and the record of it.
          const item = await tx.items.findForUpdate(command.brandId, command.itemId);
          if (item === undefined) return err(notFound());
          const editable = checkEditable(item.status, 'edit');
          if (!editable.ok) return editable;
          const assets = await tx.media.ofItem(command.brandId, item.id);
          const created = createMediaReview(assets, command.review, {
            id: deps.ids.next<'MediaReviewId'>(),
            tenantId: command.tenantId,
            brandId: command.brandId,
            itemId: item.id,
            createdBy: command.actor,
            createdAt: deps.clock.now(),
          });
          if (!created.ok) return created;
          const review = created.value;
          await tx.mediaReviews.insert(review);
          expectOk(await audited(tx, review));
          return ok({
            status: mediaReviewStatus(assets, review),
            hasSound: hasSound(assets),
            latest: review,
          });
        },
      ),
  };
}
