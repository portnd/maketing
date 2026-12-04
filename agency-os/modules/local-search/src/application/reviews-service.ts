import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { prohibitedClaimSeeds, resolvePlaybook } from '@agency-os/onboarding/contract';
import {
  APPROVAL_KINDS,
  decide,
  ensureEditable,
  markDone,
  submit,
  type Decision,
} from '../domain/approval.js';
import type { LocationId, ReviewId, ReviewReplyId } from '../domain/ids.js';
import { validateReplyBody, type ReplyStatus, type ReviewReply } from '../domain/reply.js';
import { readReviewExport, resolveEscalation, type Review } from '../domain/review.js';
import {
  actorOf,
  approvalOf,
  audit,
  notFound,
  publish,
  scopeOf,
  withBrand,
  type Command,
  type LocalSearchDependencies,
} from './context.js';
import type { BrandRef, LocalSearchTransaction, Page, PageOf, ReviewFilter } from './ports.js';

export interface ReviewImport {
  /** Distinct reviews in the file. */
  readonly received: number;
  readonly imported: number;
  /** Already stored from an earlier import. */
  readonly duplicates: number;
  /** New one-to-three-star reviews, escalated now. */
  readonly escalated: number;
  readonly reviews: readonly Review[];
}

export interface DecisionInput {
  readonly decision: Decision;
  readonly note?: string | undefined;
}

export interface ReviewsService {
  /** Imports the listing's own reviews from a CSV export: all rows or none. */
  importReviews(
    command: Command<{ locationId: LocationId; csv: string }>,
  ): Promise<Result<ReviewImport, AppError>>;
  getReview(ref: BrandRef, reviewId: ReviewId): Promise<Result<Review, AppError>>;
  listReviews(
    ref: BrandRef,
    filter: ReviewFilter,
    page: Page,
  ): Promise<Result<PageOf<Review>, AppError>>;
  resolveEscalation(
    command: Command<{ reviewId: ReviewId; note: string }>,
  ): Promise<Result<Review, AppError>>;

  /** A reply draft for one review; checked against the reply rules first. */
  draftReply(
    command: Command<{ reviewId: ReviewId; body: string }>,
  ): Promise<Result<ReviewReply, AppError>>;
  updateReply(
    command: Command<{ replyId: ReviewReplyId; body: string }>,
  ): Promise<Result<ReviewReply, AppError>>;
  getReply(ref: BrandRef, replyId: ReviewReplyId): Promise<Result<ReviewReply, AppError>>;
  listReplies(
    ref: BrandRef,
    filter: { readonly status?: ReplyStatus | undefined; readonly reviewId?: ReviewId | undefined },
    page: Page,
  ): Promise<Result<PageOf<ReviewReply>, AppError>>;
  submitReply(command: Command<{ replyId: ReviewReplyId }>): Promise<Result<ReviewReply, AppError>>;
  decideReply(
    command: Command<{ replyId: ReviewReplyId } & DecisionInput>,
  ): Promise<Result<ReviewReply, AppError>>;
  markReplyPosted(
    command: Command<{ replyId: ReviewReplyId }>,
  ): Promise<Result<ReviewReply, AppError>>;
}

const DECIDED = { approve: 'approved', reject: 'rejected' } as const;
const reviewTarget = (id: string) => ({ type: 'local_search_review', id });
const replyTarget = (id: string) => ({ type: 'local_search_review_reply', id });

export function createReviewsService(deps: LocalSearchDependencies): ReviewsService {
  /** The brand's prohibited claims: its playbook's seeds and its approved guardrails. */
  async function prohibitedClaims(ref: BrandRef): Promise<readonly string[]> {
    const [model, profile] = await Promise.all([
      deps.brands.brandModel(ref),
      deps.brands.approvedProfile(ref),
    ]);
    const seeds = model === null ? [] : prohibitedClaimSeeds(resolvePlaybook(model));
    return [...new Set([...seeds, ...(profile?.prohibitedClaims ?? [])])];
  }

  async function lockedReply(
    tx: LocalSearchTransaction,
    command: Command<{ replyId: ReviewReplyId }>,
  ): Promise<Result<ReviewReply, AppError>> {
    const reply = await tx.store.findReply(command.brandId, command.replyId, 'update');
    return reply === undefined ? err(notFound('Reply')) : ok(reply);
  }

  async function ratingOf(tx: LocalSearchTransaction, reply: ReviewReply): Promise<number> {
    const review = await tx.store.findReview(reply.brandId, reply.reviewId);
    /* v8 ignore next -- the composite foreign key keeps the review of every reply. */
    if (review === undefined) throw new Error(`Review ${reply.reviewId} is missing`);
    return review.rating;
  }

  return {
    async importReviews(command) {
      const now = deps.clock.now();
      const read = readReviewExport(command.csv, command.locationId, now);
      if (!read.ok) return read;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const location = await tx.store.findLocation(command.brandId, command.locationId);
        if (location === undefined) return err(notFound('Location'));
        const inserted = await tx.store.insertReviews(
          read.value.map((review) => ({
            ...review,
            id: deps.ids.next<'ReviewId'>(),
            brandId: command.brandId,
            locationId: location.id,
            escalatedAt: review.escalation === 'open' ? now : null,
            importedBy: actorOf(command),
          })),
        );
        const escalated = inserted.filter((review) => review.escalation === 'open');
        // Each negative review goes to a person at once (ACTION_PLAN §8.6): ids and stars only.
        for (const review of escalated) {
          await publish(tx.effects, now, {
            aggregateType: 'local_search_review',
            aggregateId: review.id,
            eventType: 'local_search.negative_review_escalated',
            payload: {
              reviewId: review.id,
              brandId: command.brandId,
              locationId: location.id,
              rating: review.rating,
            },
          });
        }
        const summary = {
          received: read.value.length,
          imported: inserted.length,
          duplicates: read.value.length - inserted.length,
          escalated: escalated.length,
        };
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.reviews_imported',
          { type: 'local_search_location', id: location.id },
          summary,
        );
        return ok({ ...summary, reviews: inserted });
      });
    },

    getReview: (ref, reviewId) =>
      withBrand(deps, ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const review = await tx.store.findReview(ref.brandId, reviewId);
          return review === undefined ? err(notFound('Review')) : ok(review);
        }),
      ),

    listReviews: (ref, filter, page) =>
      withBrand(deps, ref, async () =>
        ok(
          await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.store.listReviews(ref.brandId, filter, page),
          ),
        ),
      ),

    resolveEscalation: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const review = await tx.store.findReview(command.brandId, command.reviewId, 'update');
        if (review === undefined) return err(notFound('Review'));
        const note = resolveEscalation(review, command.note);
        if (!note.ok) return note;
        const now = deps.clock.now();
        const resolved = await tx.store.updateReviewEscalation({
          ...review,
          escalation: 'resolved',
          resolvedBy: command.userId,
          resolvedAt: now,
          resolutionNote: note.value,
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.escalation_resolved',
          reviewTarget(review.id),
          { rating: review.rating },
        );
        return ok(resolved);
      }),

    async draftReply(command) {
      const claims = await prohibitedClaims(command);
      return deps.uow.run(scopeOf(command), async (tx) => {
        const review = await tx.store.findReview(command.brandId, command.reviewId);
        if (review === undefined) return err(notFound('Review'));
        const body = validateReplyBody(command.body, review.rating, claims);
        if (!body.ok) return body;
        const now = deps.clock.now();
        const inserted = await tx.store.insertReply({
          id: deps.ids.next<'ReviewReplyId'>(),
          brandId: command.brandId,
          reviewId: review.id,
          body: body.value,
          status: 'draft',
          approvalId: null,
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          doneBy: null,
          doneAt: null,
          createdBy: actorOf(command),
        });
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.reply_drafted',
          replyTarget(inserted.value.id),
          { reviewId: review.id, rating: review.rating },
        );
        return inserted;
      });
    },

    async updateReply(command) {
      const claims = await prohibitedClaims(command);
      return deps.uow.run(scopeOf(command), async (tx) => {
        const reply = await lockedReply(tx, command);
        if (!reply.ok) return reply;
        const editable = ensureEditable(reply.value);
        if (!editable.ok) return editable;
        const body = validateReplyBody(command.body, await ratingOf(tx, reply.value), claims);
        if (!body.ok) return body;
        const updated = await tx.store.updateReply({ ...reply.value, body: body.value });
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'local_search.reply_updated',
          replyTarget(updated.id),
          { reviewId: updated.reviewId },
        );
        return ok(updated);
      });
    },

    getReply: (ref, replyId) =>
      withBrand(deps, ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const reply = await tx.store.findReply(ref.brandId, replyId);
          return reply === undefined ? err(notFound('Reply')) : ok(reply);
        }),
      ),

    listReplies: (ref, filter, page) =>
      withBrand(deps, ref, async () =>
        ok(
          await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.store.listReplies(ref.brandId, filter, page),
          ),
        ),
      ),

    async submitReply(command) {
      const claims = await prohibitedClaims(command);
      return deps.uow.run(scopeOf(command), async (tx) => {
        const reply = await lockedReply(tx, command);
        if (!reply.ok) return reply;
        const patch = submit<'posted'>(reply.value);
        if (!patch.ok) return patch;
        // The brand's claims may have changed since the draft: check again before a person sees it.
        const rating = await ratingOf(tx, reply.value);
        const body = validateReplyBody(reply.value.body, rating, claims);
        if (!body.ok) return body;
        const opened = await tx.approvals.open({
          kind: APPROVAL_KINDS.reply,
          subject: replyTarget(reply.value.id),
          requestedBy: actorOf(command),
          payload: {
            brandId: command.brandId,
            replyId: reply.value.id,
            reviewId: reply.value.reviewId,
            rating,
          },
        });
        /* v8 ignore next -- opening a request only fails on a bug or a lost database. */
        if (!opened.ok) throw opened.error;
        const submitted = await tx.store.updateReply({
          ...reply.value,
          ...patch.value,
          status: 'pending_approval',
          approvalId: opened.value.approvalId,
        });
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'local_search.reply_submitted',
          replyTarget(submitted.id),
          { approvalId: opened.value.approvalId },
        );
        return ok(submitted);
      });
    },

    decideReply: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const reply = await lockedReply(tx, command);
        if (!reply.ok) return reply;
        const now = deps.clock.now();
        const patch = decide<'posted'>(
          reply.value,
          { decision: command.decision, by: command.userId, note: command.note },
          now,
        );
        if (!patch.ok) return patch;
        const decided = await tx.approvals.decide({
          approvalId: approvalOf(reply.value),
          kind: APPROVAL_KINDS.reply,
          decision: command.decision,
          decidedBy: command.userId,
          note: command.note,
        });
        if (!decided.ok) return decided;
        const updated = await tx.store.updateReply({
          ...reply.value,
          ...patch.value,
          status: DECIDED[command.decision],
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          `local_search.reply_${DECIDED[command.decision]}`,
          replyTarget(updated.id),
          { approvalId: approvalOf(updated) },
        );
        return ok(updated);
      }),

    markReplyPosted: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const reply = await lockedReply(tx, command);
        if (!reply.ok) return reply;
        const now = deps.clock.now();
        const patch = markDone(reply.value, 'posted', command.userId, now);
        if (!patch.ok) return patch;
        const posted = await tx.store.updateReply({
          ...reply.value,
          ...patch.value,
          status: 'posted',
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.reply_posted',
          replyTarget(posted.id),
          { reviewId: posted.reviewId },
        );
        return ok(posted);
      }),
  };
}
