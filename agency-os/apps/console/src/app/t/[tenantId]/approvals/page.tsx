import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { decideApprovalAction } from '../../../actions';
import { load, requireApi } from '../../../../server/request';
import { moduleDecisionHref } from '../../../../ui/approval-links';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '../../../../ui/components';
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
  const approvals = await load(here, () => api.listApprovals(tenantId));

  return (
    <>
      <PageHeader
        title="คิวอนุมัติ"
        description="งานที่ AI หรือทีมเสนอ และต้องมีคนอนุมัติก่อนดำเนินการ เรียงจากรายการที่รอนานที่สุด"
      />
      {approvals.length === 0 ? (
        <EmptyState>ไม่มีรายการรออนุมัติ</EmptyState>
      ) : (
        <ul className="space-y-4">
          {approvals.map((approval) => {
            const decidedElsewhere = moduleDecisionHref(tenantId, approval);
            return (
              <li key={approval.id}>
                <Card>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="font-medium">{approval.kind}</span>
                    <Badge tone="warning">{approvalStatusLabel(approval.status)}</Badge>
                    <span className="text-xs text-slate-500">
                      เสนอโดย {actorLabel(approval.requestedBy.type)} · หมดเวลา{' '}
                      {formatDateTime(approval.expiresAt)}
                    </span>
                  </div>
                  <pre className="mb-4 max-h-64 overflow-auto rounded-md bg-slate-50 p-3 text-xs whitespace-pre-wrap">
                    {JSON.stringify(approval.payload, null, 2)}
                  </pre>
                  {decidedElsewhere === undefined ? (
                    <DecisionForm
                      approvalId={approval.id}
                      action={decideApprovalAction.bind(null, tenantId, approval.id)}
                    />
                  ) : (
                    <Link href={decidedElsewhere} className={buttonClass('secondary')}>
                      {approval.kind === 'content.review'
                        ? 'เปิดคอนเทนต์เพื่อตรวจและอนุมัติ'
                        : approval.kind === 'feedback.gap_document'
                          ? 'เปิดเอกสารที่ร่างเพื่อตรวจและอนุมัติ'
                          : approval.kind === 'media.budget_proposal'
                            ? 'เปิดข้อเสนอปรับงบพร้อมตัวเลขที่อ้างอิง'
                            : 'อ่านและตัดสินในหน้าไปป์ไลน์ B2B'}
                    </Link>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
