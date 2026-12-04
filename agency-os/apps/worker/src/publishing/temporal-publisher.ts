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
import { contentItemEmbedding } from '../workflows/embed-content-item.js';
import type { ContentItemInput } from '../activities/content-embedding-activities.js';
import {
  brandProfileExtraction,
  type ExtractBrandProfileInput,
} from '../workflows/extract-brand-profile.js';
import type { SitePerformanceInput } from '../activities/web-activities.js';
import { sitePerformanceMeasurement } from '../workflows/site-performance.js';

export const approvalGateWorkflowId = (approvalId: string): string => `approval-gate-${approvalId}`;
export const brandDocumentEmbeddingWorkflowId = (documentId: string): string =>
  `brand-document-embedding-${documentId}`;

export const contentItemEmbeddingWorkflowId = (itemId: string): string =>
  `content-item-embedding-${itemId}`;

export const brandProfileExtractionWorkflowId = (extractionId: string): string =>
  `brand-profile-extraction-${extractionId}`;

export const sitePerformanceWorkflowId = (runId: string): string => `site-performance-${runId}`;

const documentAddedPayload = z.object({ documentId: z.uuid(), brandId: z.uuid() });
const contentPublishedPayload = z.object({ itemId: z.uuid(), brandId: z.uuid() });
const extractionRequestedPayload = z.object({ extractionId: z.uuid(), brandId: z.uuid() });
// The run is all the workflow needs; events carry programId since ADR 0046 (projectId before).
const performanceRequestedPayload = z.object({ runId: z.uuid(), brandId: z.uuid() });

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
        case 'content.published': {
          // Published text never changes (publish → archive only), so one embedding per item;
          // the daily back-fill covers a run that failed closed.
          const payload = contentPublishedPayload.parse(event.payload);
          const input: ContentItemInput = { tenantId: event.tenantId, itemId: payload.itemId };
          await idempotently(() =>
            options.workflows.start(contentItemEmbedding, {
              ...start,
              workflowId: contentItemEmbeddingWorkflowId(payload.itemId),
              args: [input],
            }),
          );
          return;
        }
        case 'brand_profile.extraction_requested': {
          const payload = extractionRequestedPayload.parse(event.payload);
          const input: ExtractBrandProfileInput = {
            tenantId: event.tenantId,
            extractionId: payload.extractionId,
          };
          await idempotently(() =>
            options.workflows.start(brandProfileExtraction, {
              ...start,
              workflowId: brandProfileExtractionWorkflowId(payload.extractionId),
              args: [input],
            }),
          );
          return;
        }
        case 'web.performance_run_requested': {
          // One measurement per requested run (ADR 0044 §5, ADR 0046); the run settles it once.
          const payload = performanceRequestedPayload.parse(event.payload);
          const input: SitePerformanceInput = { tenantId: event.tenantId, runId: payload.runId };
          await idempotently(() =>
            options.workflows.start(sitePerformanceMeasurement, {
              ...start,
              workflowId: sitePerformanceWorkflowId(payload.runId),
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
