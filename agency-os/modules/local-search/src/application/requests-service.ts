import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { resolvePlaybook, type ReviewRequestTrigger } from '@agency-os/onboarding/contract';
import { APPROVAL_KINDS, decide, ensureEditable, markDone, submit } from '../domain/approval.js';
import type { LocationId, ReviewRequestId } from '../domain/ids.js';
import type { Location } from '../domain/location.js';
import {
  defaultRequestMessage,
  isCapped,
  REQUEST_CHANNELS,
  triggerApplies,
  validateContact,
  validateRequestMessage,
  type ContactRef,
  type RequestChannel,
  type RequestStatus,
  type ReviewRequest,
} from '../domain/review-request.js';
import { conflict, invalid, oneOf } from '../domain/validation.js';
import {
  actorOf,
  approvalOf,
  audit,
  notFound,
  scopeOf,
  withBrand,
  type Command,
  type LocalSearchDependencies,
} from './context.js';
import type { Actor, BrandRef, LocalSearchTransaction, Page, PageOf } from './ports.js';
import type { DecisionInput } from './reviews-service.js';

export interface ManualRequestInput {
  readonly contact: { readonly kind: string; readonly ref: string };
  readonly channel: string;
  readonly message?: string | undefined;
  readonly locationId?: LocationId | undefined;
}

/** A finished piece of work that may open a review request (an outbox event, ADR 0050). */
export interface TriggerInput extends BrandRef {
  readonly trigger: ReviewRequestTrigger;
  /** The booking or deal id. */
  readonly triggerRef: string;
  readonly contact: { readonly kind: string; readonly ref: string };
}

export type TriggerOutcome =
  | { readonly outcome: 'opened' | 'skipped'; readonly request: ReviewRequest }
  | { readonly outcome: 'duplicate'; readonly request: ReviewRequest }
  | { readonly outcome: 'not_in_playbook' | 'brand_missing' };

export interface RequestsService {
  /** A person asks for a review; refused (`frequency_cap`) when the contact was asked recently. */
  createRequest(
    command: Command<{ request: ManualRequestInput }>,
  ): Promise<Result<ReviewRequest, AppError>>;
  /**
   * Opens a draft when the brand's playbook asks on this event; inside the frequency cap it is
   * recorded as skipped. Idempotent per triggering booking or deal (events arrive at least once).
   */
  openTriggeredRequest(input: TriggerInput): Promise<Result<TriggerOutcome, AppError>>;
  updateRequest(
    command: Command<{
      requestId: ReviewRequestId;
      changes: { readonly message?: string | undefined; readonly channel?: string | undefined };
    }>,
  ): Promise<Result<ReviewRequest, AppError>>;
  getRequest(ref: BrandRef, requestId: ReviewRequestId): Promise<Result<ReviewRequest, AppError>>;
  listRequests(
    ref: BrandRef,
    filter: { readonly status?: RequestStatus | undefined },
    page: Page,
  ): Promise<Result<PageOf<ReviewRequest>, AppError>>;
  submitRequest(
    command: Command<{ requestId: ReviewRequestId }>,
  ): Promise<Result<ReviewRequest, AppError>>;
  decideRequest(
    command: Command<{ requestId: ReviewRequestId } & DecisionInput>,
  ): Promise<Result<ReviewRequest, AppError>>;
  markRequestSent(
    command: Command<{ requestId: ReviewRequestId }>,
  ): Promise<Result<ReviewRequest, AppError>>;
}

const DECIDED = { approve: 'approved', reject: 'rejected' } as const;
const SYSTEM: Actor = { type: 'system', id: 'local-search-trigger' };
const requestTarget = (id: string) => ({ type: 'local_search_review_request', id });

function channelOf(value: string): Result<RequestChannel, AppError> {
  return oneOf(REQUEST_CHANNELS, value)
    ? ok(value)
    : err(
        invalid(
          'review request',
          'channel',
          `channel must be one of ${REQUEST_CHANNELS.join(', ')}`,
        ),
      );
}

/** The listing a request points to: the given one, else the first with a review link. */
function primaryListing(locations: readonly Location[]): Location | null {
  return locations.find((location) => location.reviewUrl !== null) ?? locations[0] ?? null;
}

export function createRequestsService(deps: LocalSearchDependencies): RequestsService {
  async function lockedRequest(
    tx: LocalSearchTransaction,
    command: Command<{ requestId: ReviewRequestId }>,
  ): Promise<Result<ReviewRequest, AppError>> {
    const request = await tx.store.findRequest(command.brandId, command.requestId, 'update');
    return request === undefined ? err(notFound('Review request')) : ok(request);
  }

  function newRequest(
    brandId: ReviewRequest['brandId'],
    fields: {
      readonly contact: ContactRef;
      readonly trigger: ReviewRequest['trigger'];
      readonly triggerRef: string | null;
      readonly channel: RequestChannel;
      readonly message: string | null;
      readonly location: Location | null;
      readonly skipped: boolean;
      readonly createdBy: Actor;
    },
  ): Omit<ReviewRequest, 'createdAt' | 'updatedAt'> {
    return {
      id: deps.ids.next<'ReviewRequestId'>(),
      brandId,
      locationId: fields.location?.id ?? null,
      contact: fields.contact,
      trigger: fields.trigger,
      triggerRef: fields.triggerRef,
      channel: fields.channel,
      message: fields.message,
      status: fields.skipped ? 'skipped' : 'draft',
      skipReason: fields.skipped ? 'frequency_cap' : null,
      approvalId: null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      doneBy: null,
      doneAt: null,
      createdBy: fields.createdBy,
    };
  }

  return {
    async createRequest(command) {
      const contact = validateContact(command.request.contact);
      if (!contact.ok) return contact;
      const channel = channelOf(command.request.channel);
      if (!channel.ok) return channel;
      const given = command.request.message;
      const message = given === undefined ? undefined : validateRequestMessage(given);
      if (message !== undefined && !message.ok) return message;
      return deps.uow.run(scopeOf(command), async (tx) => {
        let location: Location | null;
        if (command.request.locationId === undefined) {
          location = primaryListing(await tx.store.listLocations(command.brandId));
        } else {
          location =
            (await tx.store.findLocation(command.brandId, command.request.locationId)) ?? null;
          if (location === null) return err(notFound('Location'));
        }
        await tx.store.lockContact(command.brandId, contact.value);
        const now = deps.clock.now();
        if (isCapped(await tx.store.contactHistory(command.brandId, contact.value), now)) {
          return err(
            conflict('This contact was asked for a review recently', {
              reason: 'frequency_cap',
            }),
          );
        }
        const inserted = await tx.store.insertRequest(
          newRequest(command.brandId, {
            contact: contact.value,
            trigger: 'manual',
            triggerRef: null,
            channel: channel.value,
            message: message?.value ?? defaultRequestMessage(location),
            location,
            skipped: false,
            createdBy: actorOf(command),
          }),
          now,
        );
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.review_request_opened',
          requestTarget(inserted.value.id),
          { trigger: 'manual', contactKind: contact.value.kind, channel: channel.value },
        );
        return inserted;
      });
    },

    async openTriggeredRequest(input) {
      const contact = validateContact(input.contact);
      if (!contact.ok) return contact;
      const model = await deps.brands.brandModel(input);
      if (model === null) return ok({ outcome: 'brand_missing' });
      if (!triggerApplies(resolvePlaybook(model), input.trigger)) {
        return ok({ outcome: 'not_in_playbook' });
      }
      return deps.uow.run({ tenantId: input.tenantId }, async (tx) => {
        await tx.store.lockContact(input.brandId, contact.value);
        const existing = await tx.store.findTriggered(
          input.brandId,
          input.trigger,
          input.triggerRef,
        );
        if (existing !== undefined) return ok({ outcome: 'duplicate', request: existing });
        const now = deps.clock.now();
        const skipped = isCapped(await tx.store.contactHistory(input.brandId, contact.value), now);
        const location = primaryListing(await tx.store.listLocations(input.brandId));
        const inserted = await tx.store.insertRequest(
          newRequest(input.brandId, {
            contact: contact.value,
            trigger: input.trigger,
            triggerRef: input.triggerRef,
            channel: 'line',
            message: skipped ? null : defaultRequestMessage(location),
            location,
            skipped,
            createdBy: SYSTEM,
          }),
          now,
        );
        // The contact lock and the trigger lookup make a duplicate impossible here.
        /* v8 ignore next */
        if (!inserted.ok) throw inserted.error;
        await audit(
          tx.effects,
          SYSTEM,
          now,
          skipped ? 'local_search.review_request_skipped' : 'local_search.review_request_opened',
          requestTarget(inserted.value.id),
          {
            trigger: input.trigger,
            contactKind: contact.value.kind,
            skipReason: inserted.value.skipReason,
          },
        );
        return ok({ outcome: skipped ? 'skipped' : 'opened', request: inserted.value });
      });
    },

    async updateRequest(command) {
      const { message, channel } = command.changes;
      const checkedMessage = message === undefined ? undefined : validateRequestMessage(message);
      if (checkedMessage !== undefined && !checkedMessage.ok) return checkedMessage;
      const checkedChannel = channel === undefined ? undefined : channelOf(channel);
      if (checkedChannel !== undefined && !checkedChannel.ok) return checkedChannel;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const request = await lockedRequest(tx, command);
        if (!request.ok) return request;
        const editable = ensureEditable(request.value);
        if (!editable.ok) return editable;
        const updated = await tx.store.updateRequest({
          ...request.value,
          message: checkedMessage?.value ?? request.value.message,
          channel: checkedChannel?.value ?? request.value.channel,
        });
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'local_search.review_request_updated',
          requestTarget(updated.id),
          { channel: updated.channel },
        );
        return ok(updated);
      });
    },

    getRequest: (ref, requestId) =>
      withBrand(deps, ref, () =>
        deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
          const request = await tx.store.findRequest(ref.brandId, requestId);
          return request === undefined ? err(notFound('Review request')) : ok(request);
        }),
      ),

    listRequests: (ref, filter, page) =>
      withBrand(deps, ref, async () =>
        ok(
          await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.store.listRequests(ref.brandId, filter, page),
          ),
        ),
      ),

    submitRequest: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const request = await lockedRequest(tx, command);
        if (!request.ok) return request;
        const patch = submit<'sent'>(request.value);
        if (!patch.ok) return patch;
        if (request.value.message === null) {
          return err(
            conflict('Write the message before submitting the request', {
              reason: 'message_missing',
            }),
          );
        }
        const message = validateRequestMessage(request.value.message);
        if (!message.ok) return message;
        const opened = await tx.approvals.open({
          kind: APPROVAL_KINDS.request,
          subject: requestTarget(request.value.id),
          requestedBy: actorOf(command),
          payload: {
            brandId: command.brandId,
            requestId: request.value.id,
            trigger: request.value.trigger,
            contactKind: request.value.contact.kind,
            channel: request.value.channel,
          },
        });
        /* v8 ignore next -- opening a request only fails on a bug or a lost database. */
        if (!opened.ok) throw opened.error;
        const submitted = await tx.store.updateRequest({
          ...request.value,
          ...patch.value,
          status: 'pending_approval',
          approvalId: opened.value.approvalId,
        });
        await audit(
          tx.effects,
          actorOf(command),
          deps.clock.now(),
          'local_search.review_request_submitted',
          requestTarget(submitted.id),
          { approvalId: opened.value.approvalId },
        );
        return ok(submitted);
      }),

    decideRequest: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const request = await lockedRequest(tx, command);
        if (!request.ok) return request;
        const now = deps.clock.now();
        const patch = decide<'sent'>(
          request.value,
          { decision: command.decision, by: command.userId, note: command.note },
          now,
        );
        if (!patch.ok) return patch;
        const decided = await tx.approvals.decide({
          approvalId: approvalOf(request.value),
          kind: APPROVAL_KINDS.request,
          decision: command.decision,
          decidedBy: command.userId,
          note: command.note,
        });
        if (!decided.ok) return decided;
        const updated = await tx.store.updateRequest({
          ...request.value,
          ...patch.value,
          status: DECIDED[command.decision],
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          `local_search.review_request_${DECIDED[command.decision]}`,
          requestTarget(updated.id),
          { approvalId: approvalOf(updated) },
        );
        return ok(updated);
      }),

    markRequestSent: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const request = await lockedRequest(tx, command);
        if (!request.ok) return request;
        const now = deps.clock.now();
        const patch = markDone(request.value, 'sent', command.userId, now);
        if (!patch.ok) return patch;
        const sent = await tx.store.updateRequest({
          ...request.value,
          ...patch.value,
          status: 'sent',
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'local_search.review_request_sent',
          requestTarget(sent.id),
          { channel: sent.channel },
        );
        return ok(sent);
      }),
  };
}
