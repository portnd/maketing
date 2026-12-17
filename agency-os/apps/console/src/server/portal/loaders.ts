import type { Anomaly, ApiClient, Brand, ContentItem, WeeklySummary } from '../api/client';
import type { KillSwitch } from '../api/media-client';
import type { Outreach, Proposal } from '../api/pipeline-client';
import type { PortalAccess } from './access';
import { goingAhead, nextDays, pipelineHeadline, type PipelineHeadline } from './view';

/**
 * The portal's reads (ADR 0039). Each page asks only for what the user may see, so a role without
 * a permission never triggers a refusal it would have to explain; the API checks every call
 * anyway. Independent reads run in parallel.
 */

export interface PendingApprovals {
  readonly content: readonly ContentItem[];
  readonly outreach: readonly Outreach[];
  readonly proposals: readonly Proposal[];
}

const none = <T>(): Promise<readonly T[]> => Promise.resolve([]);

/** Content the team passed on (ADR 0055) and pipeline items pending approval, first page of each, oldest first. */
export async function pendingApprovals(
  api: ApiClient,
  tenantId: string,
  brandId: string,
  access: PortalAccess,
): Promise<PendingApprovals> {
  const [content, outreach, proposals] = await Promise.all([
    access.seeContent ? api.listContent(tenantId, brandId, 'client_review') : none<ContentItem>(),
    access.seePipeline
      ? api.pipeline.listOutreach(tenantId, brandId, { status: 'pending_approval' })
      : none<Outreach>(),
    access.seePipeline
      ? api.pipeline.listProposals(tenantId, brandId, { status: 'pending_approval' })
      : none<Proposal>(),
  ]);
  const oldestFirst = <T extends { readonly createdAt: string }>(items: readonly T[]): T[] =>
    [...items].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    content: oldestFirst(content),
    outreach: oldestFirst(outreach),
    proposals: oldestFirst(proposals),
  };
}

export function pendingCount(pending: PendingApprovals): number {
  return pending.content.length + pending.outreach.length + pending.proposals.length;
}

/** How far ahead the home page counts bookings. */
export const UPCOMING_DAYS = 7;

export interface Dashboard {
  readonly summary?: WeeklySummary;
  readonly anomalies?: readonly Anomaly[];
  /** Requested or confirmed bookings in the next {@link UPCOMING_DAYS} days. */
  readonly upcomingBookings?: number;
  readonly pending: PendingApprovals;
  readonly pipeline?: readonly PipelineHeadline[];
  /** The brand's ads kill switch (ADR 0042), for a role that reads media. */
  readonly killSwitch?: KillSwitch;
}

/** Everything the brand's home page shows, as far as the user may see it and the brand uses it. */
export async function loadDashboard(
  api: ApiClient,
  tenantId: string,
  brandId: string,
  access: PortalAccess,
  tools: Brand['tools'],
  now: Date,
): Promise<Dashboard> {
  const [summary, anomalies, bookings, pending, forecast, guardrails] = await Promise.all([
    access.seeReports ? api.weeklySummary(tenantId, brandId, undefined) : undefined,
    access.seeReports ? api.listAnomalies(tenantId, brandId, 'open') : undefined,
    access.seeBookings && tools.includes('booking')
      ? api.listBookings(tenantId, brandId, nextDays(now, UPCOMING_DAYS))
      : undefined,
    pendingApprovals(api, tenantId, brandId, access),
    access.seePipeline && tools.includes('pipeline')
      ? api.pipeline.forecast(tenantId, brandId)
      : undefined,
    access.seeMedia ? api.media.getGuardrails(tenantId, brandId) : undefined,
  ]);
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(anomalies === undefined ? {} : { anomalies }),
    ...(bookings === undefined ? {} : { upcomingBookings: goingAhead(bookings).length }),
    pending,
    ...(forecast === undefined ? {} : { pipeline: pipelineHeadline(forecast) }),
    ...(guardrails === undefined ? {} : { killSwitch: guardrails.killSwitch }),
  };
}
