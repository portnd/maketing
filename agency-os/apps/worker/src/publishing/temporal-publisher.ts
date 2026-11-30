import type { EventPublisher, PublishedEvent } from '@agency-os/outbox';
import {
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdReusePolicy,
  type WorkflowClient,
} from '@temporalio/client';
import { z } from 'zod';
import {
  approvalDecidedSignal,
  approvalGate,
  type ApprovalGateInput,
} from '../workflows/approval-gate.js';
import {
  brandDocumentEmbedding,
  type EmbedBrandDocumentInput,
} from '../workflows/embed-brand-document.js';

export const approvalGateWorkflowId = (approvalId: string): string => `approval-gate-${approvalId}`;
export const brandDocumentEmbeddingWorkflowId = (documentId: string): string =>
  `brand-document-embedding-${documentId}`;

const documentAddedPayload = z.object({ documentId: z.uuid(), brandId: z.uuid() });

const requestedPayload = z.object({
  approvalId: z.uuid(),
  expiresAt: z.iso.datetime().nullable(),
});

const decidedPayload = z.object({
  approvalId: z.uuid(),
  decision: z.enum(['approve', 'reject']),
  decidedBy: z.uuid(),
});

export interface TemporalPublisherOptions {
  readonly workflows: WorkflowClient;
  readonly taskQueue: string;
}

/**
 * Turns outbox events into Temporal workflow starts and signals. Delivery is
 * at-least-once, so every operation is idempotent: a gate is started once per
 * approval (REJECT_DUPLICATE), and a decision for a gate that already finished
 * is acknowledged, not retried. Events with no subscriber here are acknowledged.
 * A malformed payload throws, so the relay retries and eventually dead-letters it.
 */
export function createTemporalEventPublisher(options: TemporalPublisherOptions): EventPublisher {
  const start = {
    taskQueue: options.taskQueue,
    workflowIdReusePolicy: WorkflowIdReusePolicy.REJECT_DUPLICATE,
  };

  async function idempotently(operation: () => Promise<unknown>): Promise<void> {
    try {
      await operation();
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
    }
  }

  return {
    async publish(event: PublishedEvent) {
      switch (event.eventType) {
        case 'approval.requested': {
          const payload = requestedPayload.parse(event.payload);
          const input: ApprovalGateInput = {
            tenantId: event.tenantId,
            approvalId: payload.approvalId,
            expiresAt: payload.expiresAt,
          };
          await idempotently(() =>
            options.workflows.start(approvalGate, {
              ...start,
              workflowId: approvalGateWorkflowId(payload.approvalId),
              args: [input],
            }),
          );
          return;
        }
        case 'approval.decided': {
          const payload = decidedPayload.parse(event.payload);
          // Signals a running gate; starts one first if the request event has not been seen yet.
          await idempotently(() =>
            options.workflows.signalWithStart(approvalGate, {
              ...start,
              workflowId: approvalGateWorkflowId(payload.approvalId),
              args: [{ tenantId: event.tenantId, approvalId: payload.approvalId, expiresAt: null }],
              signal: approvalDecidedSignal,
              signalArgs: [{ decision: payload.decision, decidedBy: payload.decidedBy }],
            }),
          );
          return;
        }
        case 'brand_document.added': {
          const payload = documentAddedPayload.parse(event.payload);
          const input: EmbedBrandDocumentInput = {
            tenantId: event.tenantId,
            documentId: payload.documentId,
          };
          await idempotently(() =>
            options.workflows.start(brandDocumentEmbedding, {
              ...start,
              workflowId: brandDocumentEmbeddingWorkflowId(payload.documentId),
              args: [input],
            }),
          );
          return;
        }
        default:
          return;
      }
    },
  };
}
