import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
} from '@agency-os/kernel';
import { checkEditable, type Actor } from '../domain/content-item.js';
import {
  createMediaReview,
  hasSound,
  mediaReviewStatus,
  type MediaReview,
  type MediaReviewInput,
  type MediaReviewStatus,
} from '../domain/media-review.js';
import type { ContentUnitOfWork, ItemRef } from './ports.js';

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
          expectOk(
            await tx.effects.audit({
              occurredAt: review.createdAt,
              actor: command.actor,
              action: 'content.media_reviewed',
              target: { type: 'content_item', id: item.id },
              metadata: {
                itemId: item.id,
                brandId: command.brandId,
                reviewId: review.id,
                reviewer: review.reviewer,
                passed: review.passed,
                sound: review.sound,
                fixes: review.fixes.length,
              },
            }),
          );
          return ok({
            status: mediaReviewStatus(assets, review),
            hasSound: hasSound(assets),
            latest: review,
          });
        },
      ),
  };
}
