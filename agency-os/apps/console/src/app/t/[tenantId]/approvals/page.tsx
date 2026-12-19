import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { decideApprovalAction } from '../../../actions';
import { load, requireApi } from '../../../../server/request';
import {
  approvalKindLabel,
  approvalOpenLabel,
  approvalTitle,
  moduleDecisionHref,
} from '../../../../ui/approval-links';
import { Badge, buttonClass, EmptyState, PageFrame, PageHeader } from '../../../../ui/components';
import { formatDateTime } from '../../../../ui/format';
import { DecisionForm } from '../../../../ui/forms/decision-form';
import { actorLabel, approvalStatusLabel } from '../../../../ui/labels';

export const metadata: Metadata = { title: 'คิวอนุมัติ' };

export default async function ApprovalsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string }>;
}): Promise<ReactNode> {
  const { tenantId } = await params;
  const here = `/t/${tenantId}/approvals`;
  const api = await requireApi(here);
  const [approvals, brands] = await load(here, () =>
    Promise.all([api.listApprovals(tenantId), api.listBrands(tenantId)]),
  );
  const brandNames = new Map(brands.map((brand) => [brand.id, brand.name]));

  return (
    <PageFrame>
      <PageHeader
        title="คิวอนุมัติ"
        description="งานที่ AI หรือทีมเสนอ และต้องมีคนอนุมัติก่อนดำเนินการ เรียงจากรายการที่รอนานที่สุด"
      />
      {approvals.length === 0 ? (
        <EmptyState>ไม่มีรายการรออนุมัติ</EmptyState>
      ) : (
        <ul className="border-t border-line">
          {approvals.map((approval) => {
            const decidedElsewhere = moduleDecisionHref(tenantId, approval);
            const facts = [
              brandNames.get(String(approval.payload['brandId'])),
              approvalKindLabel(approval.kind),
              `เสนอโดย${actorLabel(approval.requestedBy.type)}`,
              approval.expiresAt === undefined
                ? undefined
                : `หมดเวลา ${formatDateTime(approval.expiresAt)}`,
            ].filter((fact) => fact !== undefined);
            return (
              <li key={approval.id} className="border-b border-line py-4">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold">{approvalTitle(approval)}</h2>
                    <p className="text-sm text-muted">{facts.join(' · ')}</p>
                  </div>
                  {decidedElsewhere === undefined ? (
                    <Badge tone="warning">{approvalStatusLabel(approval.status)}</Badge>
                  ) : (
                    <Link
                      href={decidedElsewhere}
                      className={buttonClass('secondary')}
                      aria-label={`${approvalOpenLabel(approval.kind)}: ${approvalTitle(approval)}`}
                    >
                      {approvalOpenLabel(approval.kind)}
                    </Link>
                  )}
                </div>
                {decidedElsewhere === undefined ? (
                  <div className="mt-4 space-y-4">
                    {/* Decided here, so everything the request carries is on the page. */}
                    <pre className="max-h-64 overflow-auto rounded-lg bg-panel p-3 text-xs whitespace-pre-wrap">
                      {JSON.stringify(approval.payload, null, 2)}
                    </pre>
                    <DecisionForm
                      approvalId={approval.id}
                      action={decideApprovalAction.bind(null, tenantId, approval.id)}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </PageFrame>
  );
}
