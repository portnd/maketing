import { expectOk, type JsonObject } from '@agency-os/kernel';
import type { Actor, ContentCommand, ContentItem } from '../domain/content-item.js';
import type { GuardrailCheck } from '../domain/guardrails.js';
import { settleJob } from '../domain/production.js';
import { auditJob } from './production-audit.js';
import type { ContentTransaction } from './ports.js';

export const target = (item: ContentItem): { readonly type: string; readonly id: string } => ({
  type: 'content_item',
  id: item.id,
});

/** Audit and outbox metadata name the item, never its words (they may quote customers). */
export const ids = (item: ContentItem): JsonObject => ({ itemId: item.id, brandId: item.brandId });

const AUDIT_ACTION: Readonly<Record<ContentCommand['action'], string>> = {
  start_draft: 'content.draft_started',
  submit: 'content.submitted',
  pass_to_client: 'content.passed_to_client',
  approve: 'content.approved',
  request_changes: 'content.changes_requested',
  schedule: 'content.scheduled',
  unschedule: 'content.unscheduled',
  publish: 'content.published',
  archive: 'content.archived',
  revise: 'content.revised',
};

/** Only these transitions leave the module as events (ids only, ADR 0037). */
const OUTBOX_EVENTS: ReadonlySet<ContentCommand['action']> = new Set([
  'submit',
  'approve',
  'publish',
]);

export function checkSummary(check: GuardrailCheck): JsonObject {
  return {
    profileVersion: check.profileVersion,
    findings: check.findings.length,
    missingDisclaimers: check.missingDisclaimers.length,
    truncated: check.truncated,
  };
}

/** Moves after which nobody has to make the item any more (ADR 0062). */
const CLOSES_PRODUCTION = { submit: 'done', archive: 'cancelled' } as const;

/**
 * Writes the moved item with its audit record (and outbox event) in the caller's transaction, and
 * closes its production order when the move hands the item in or puts it away.
 */
export async function persistMove(
  tx: ContentTransaction,
  before: ContentItem,
  moved: ContentItem,
  command: ContentCommand,
  actor: Actor,
  now: Date,
): Promise<ContentItem> {
  const stored = await tx.items.update(moved);
  if (command.action === 'submit' || command.action === 'archive') {
    const job = await tx.production.openForUpdate(moved.id);
    if (job !== undefined) {
      const outcome = CLOSES_PRODUCTION[command.action];
      await tx.production.update(settleJob(job, outcome, now));
      expectOk(await auditJob(tx, job, outcome, actor, now));
    }
  }
  const metadata: JsonObject = {
    ...ids(moved),
    from: before.status,
    to: moved.status,
    ...(moved.review !== null &&
      (command.action === 'submit' ||
        command.action === 'pass_to_client' ||
        command.action === 'approve' ||
        command.action === 'request_changes') && { approvalId: moved.review.approvalId }),
    ...(command.action === 'submit' && checkSummary(command.check)),
    ...((command.action === 'approve' || command.action === 'request_changes') && {
      side: command.side,
    }),
    ...(command.action === 'schedule' && { plannedAt: command.plannedAt.toISOString() }),
  };
  expectOk(
    await tx.effects.audit({
      occurredAt: now,
      actor,
      action: AUDIT_ACTION[command.action],
      target: target(moved),
      metadata,
    }),
  );
  if (OUTBOX_EVENTS.has(command.action)) {
    expectOk(
      await tx.effects.publish({
        aggregateType: 'content_item',
        aggregateId: moved.id,
        eventType: AUDIT_ACTION[command.action],
        payload: {
          ...ids(moved),
          ...(command.action !== 'publish' &&
            moved.review !== null && { approvalId: moved.review.approvalId }),
        },
        occurredAt: now,
      }),
    );
  }
  return stored;
}
