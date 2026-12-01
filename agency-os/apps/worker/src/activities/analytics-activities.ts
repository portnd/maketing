import {
  parseLocalDate,
  RETRYABLE,
  type ConnectionRef,
  type DateWindow,
  type SyncService,
  type WindowResult,
} from '@agency-os/analytics';
import { parseId, type AppError, type Result } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface AnalyticsConnectionInput {
  readonly tenantId: string;
  readonly connectionId: string;
}

export interface AnalyticsWindowInput extends AnalyticsConnectionInput {
  readonly window: { readonly start: string; readonly end: string };
  readonly workflowId: string;
}

/** Google asks clients over the Search Analytics quota to wait 15 minutes. */
const QUOTA_BACKOFF = '15 minutes';

/**
 * The error code becomes the failure type, so workflows and the Temporal UI show why. Throttling
 * and outages are retried (throttling after a quota-sized pause); everything else is permanent
 * and was already recorded on the connection by the service.
 */
function settle<T>(result: Result<T, AppError>): T {
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw ApplicationFailure.create({
    message,
    type: code,
    nonRetryable: !RETRYABLE.includes(code),
    ...(code === 'RATE_LIMITED' ? { nextRetryDelay: QUOTA_BACKOFF } : {}),
  });
}

function invalid(): never {
  throw ApplicationFailure.nonRetryable('Invalid analytics sync input', 'VALIDATION_FAILED');
}

function parseRef(input: AnalyticsConnectionInput): ConnectionRef {
  const tenantId = parseId('TenantId', input.tenantId);
  const connectionId = parseId('ConnectionId', input.connectionId);
  if (!tenantId.ok || !connectionId.ok) invalid();
  return { tenantId: tenantId.value, connectionId: connectionId.value };
}

function parseWindow(window: AnalyticsWindowInput['window']): DateWindow {
  const start = parseLocalDate(window.start);
  const end = parseLocalDate(window.end);
  if (start === undefined || end === undefined || start > end) invalid();
  return { start, end };
}

export interface AnalyticsActivities {
  listDueAnalyticsConnections(): Promise<readonly AnalyticsConnectionInput[]>;
  planAnalyticsSync(input: AnalyticsConnectionInput): Promise<readonly DateWindow[]>;
  syncAnalyticsWindow(input: AnalyticsWindowInput): Promise<WindowResult>;
}

export function createAnalyticsActivities(deps: {
  readonly sync: SyncService;
  /** Connections started per scheduled run; the rest are picked up an hour later. */
  readonly dueBatchSize: number;
}): AnalyticsActivities {
  return {
    async listDueAnalyticsConnections() {
      const due = await deps.sync.listDueConnections(deps.dueBatchSize);
      return due.map((ref) => ({ tenantId: ref.tenantId, connectionId: ref.connectionId }));
    },
    async planAnalyticsSync(input) {
      return settle(await deps.sync.planSync(parseRef(input)));
    },
    async syncAnalyticsWindow(input) {
      if (input.workflowId.length === 0 || input.workflowId.length > 200) invalid();
      return settle(
        await deps.sync.syncWindow(parseRef(input), parseWindow(input.window), input.workflowId),
      );
    },
  };
}
