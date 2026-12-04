import type { Approval } from '../server/api/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const asId = (value: unknown): string | undefined =>
  typeof value === 'string' && UUID.test(value) ? value : undefined;

/**
 * Where a request decided by its own module is decided, so the approvals queue links there
 * instead of deciding blind (the API refuses a generic decision on these kinds anyway):
 * - pipeline outreach and proposals (ADR 0036): their page, under `pipeline.approve`;
 * - content reviews (ADR 0037): the item's page, which shows the words with the guardrail
 *   findings marked, under `content.approve`;
 * - gap documents (ADR 0038): the draft's page, with the questions it answers, under
 *   `feedback.approve`;
 * - playbook lessons (ADR 0040): the brand's growth tab, which shows the lesson with its
 *   evidence, under `content.approve`;
 * - budget proposals (ADR 0042): the proposal's page, with the performance numbers it cites,
 *   under `media.approve`;
 * - persona confirmations (ADR 0035): the brand's audience tab, which shows the persona with its
 *   findings and evidence, under `brand.profile.approve`;
 * - Keyword Planner exports (ADR 0045): the brand's audience tab, which shows every row exactly as
 *   Planner showed it, under `brand.profile.approve`;
 * - the brand research gate (ADR 0047): the brand's research tab, which shows the dossier and its
 *   checks, under `research.manage`; the launch gates it replaced (ADR 0044) link there too, for
 *   any request still listed from before.
 * - review replies and review requests (ADR 0050): the brand's Local / รีวิว tab, at the reply
 *   or request with the review it answers, under `local_search.approve`.
 * Undefined for every other kind. The payload is data from the API; only well-formed ids make
 * it into a link.
 */
export function moduleDecisionHref(tenantId: string, approval: Approval): string | undefined {
  const brandId = asId(approval.payload['brandId']);
  if (brandId === undefined) return undefined;
  const brand = `/t/${tenantId}/brands/${brandId}`;
  if (approval.kind === 'pipeline.outreach') {
    const draftId = asId(approval.payload['outreachDraftId']);
    return draftId === undefined ? undefined : `${brand}/pipeline/outreach/${draftId}`;
  }
  if (approval.kind === 'pipeline.proposal') {
    const proposalId = asId(approval.payload['proposalId']);
    return proposalId === undefined ? undefined : `${brand}/pipeline/proposals/${proposalId}`;
  }
  if (approval.kind === 'content.review') {
    const itemId = asId(approval.subject.id);
    return itemId === undefined ? undefined : `${brand}/content/${itemId}`;
  }
  if (approval.kind === 'feedback.gap_document') {
    const documentId = asId(approval.subject.id);
    return documentId === undefined ? undefined : `${brand}/feedback/documents/${documentId}`;
  }
  if (approval.kind === 'growth.lesson') {
    const lessonId = asId(approval.subject.id);
    return lessonId === undefined ? undefined : `${brand}/growth#lesson-${lessonId}`;
  }
  if (approval.kind === 'insight.persona') {
    const personaId = asId(approval.subject.id);
    return personaId === undefined ? undefined : `${brand}/audience#persona-${personaId}`;
  }
  if (approval.kind === 'insight.planner_export') {
    const exportId = asId(approval.subject.id);
    return exportId === undefined ? undefined : `${brand}/audience#planner-export-${exportId}`;
  }
  if (
    approval.kind === 'web.research.dossier_approved' ||
    approval.kind === 'web.launch.research_approved' ||
    approval.kind === 'web.launch.personas_confirmed'
  ) {
    return `${brand}/research#gate`;
  }
  if (approval.kind === 'local_search.review_reply') {
    const replyId = asId(approval.payload['replyId']);
    return replyId === undefined ? undefined : `${brand}/local#reply-${replyId}`;
  }
  if (approval.kind === 'local_search.review_request') {
    const requestId = asId(approval.payload['requestId']);
    return requestId === undefined ? undefined : `${brand}/local#request-${requestId}`;
  }
  if (approval.kind === 'media.budget_proposal') {
    const proposalId = asId(approval.subject.id);
    return proposalId === undefined ? undefined : `${brand}/media/proposals/${proposalId}`;
  }
  return undefined;
}
