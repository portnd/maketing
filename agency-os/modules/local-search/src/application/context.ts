import {
  AppError,
  err,
  expectOk,
  type Clock,
  type IdGenerator,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import type {
  Actor,
  BrandFacts,
  BrandRef,
  ContentIdeas,
  GbpConnector,
  LocalSearchEffects,
  LocalSearchScope,
  LocalSearchUnitOfWork,
  ResearchSource,
} from './ports.js';

export interface LocalSearchDependencies {
  readonly uow: LocalSearchUnitOfWork;
  readonly brands: BrandFacts;
  readonly research: ResearchSource;
  readonly content: ContentIdeas;
  readonly gbp: GbpConnector;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Who acts and in which brand. Every change but a triggered review request is made by a person,
 * in the Ops Console or through a chat holding that person's token (ADR 0030).
 */
export type Command<T = unknown> = BrandRef & { readonly userId: UserId } & T;

export const actorOf = (command: Command): Actor => ({ type: 'user', id: command.userId });

export const notFound = (what: string): AppError => new AppError('NOT_FOUND', `${what} not found`);

/** The tenant and the acting person, as RLS and the approvals module see them. */
export function scopeOf(command: Command): LocalSearchScope {
  return { tenantId: command.tenantId, userId: command.userId };
}

/** Audits inside the transaction; a failure rolls the whole change back. */
export async function audit(
  effects: LocalSearchEffects,
  actor: Actor,
  now: Date,
  action: string,
  target: { readonly type: string; readonly id: string },
  metadata: Record<string, string | number | boolean | null | readonly string[]>,
): Promise<void> {
  expectOk(await effects.audit({ occurredAt: now, actor, action, target, metadata }));
}

/** Publishes inside the transaction (ids and numbers only; subscribers read the rest). */
export async function publish(
  effects: LocalSearchEffects,
  now: Date,
  event: {
    readonly aggregateType: string;
    readonly aggregateId: string;
    readonly eventType: string;
    readonly payload: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  expectOk(await effects.publish({ ...event, occurredAt: now }));
}

/** Reads answer NOT_FOUND for a brand the tenant does not have, like every brand route. */
export async function withBrand<T>(
  deps: LocalSearchDependencies,
  ref: BrandRef,
  read: () => Promise<Result<T, AppError>>,
): Promise<Result<T, AppError>> {
  if ((await deps.brands.brandModel(ref)) === null) return err(notFound('Brand'));
  return read();
}

/** Submitted items always carry their approval request (the table's CHECK guarantees it). */
export function approvalOf(item: {
  readonly id: string;
  readonly approvalId: string | null;
}): string {
  /* v8 ignore next 3 -- unreachable: pending_approval and later always have an approval id. */
  if (item.approvalId === null) {
    throw new Error(`Item ${item.id} has no approval request`);
  }
  return item.approvalId;
}
