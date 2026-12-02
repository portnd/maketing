import type { Approval } from '../server/api/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const asId = (value: unknown): string | undefined =>
  typeof value === 'string' && UUID.test(value) ? value : undefined;

/**
 * Where a request decided by its own module is decided (ADR 0036): pipeline outreach and
 * proposals are approved on their page, under `pipeline.approve`, not in the generic queue.
 * Undefined for every other kind. The payload is data from the API; only well-formed ids make
 * it into a link.
 */
export function moduleDecisionHref(tenantId: string, approval: Approval): string | undefined {
  const brandId = asId(approval.payload['brandId']);
  if (brandId === undefined) return undefined;
  const base = `/t/${tenantId}/brands/${brandId}/pipeline`;
  if (approval.kind === 'pipeline.outreach') {
    const draftId = asId(approval.payload['outreachDraftId']);
    return draftId === undefined ? undefined : `${base}/outreach/${draftId}`;
  }
  if (approval.kind === 'pipeline.proposal') {
    const proposalId = asId(approval.payload['proposalId']);
    return proposalId === undefined ? undefined : `${base}/proposals/${proposalId}`;
  }
  return undefined;
}
