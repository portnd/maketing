import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  decideReviewAction,
  markSentAction,
  recordProposalOutcomeAction,
  submitForApprovalAction,
} from '../../../../../../../actions';
import { load, requireApi } from '../../../../../../../../server/request';
import { Card } from '../../../../../../../../ui/components';
import { ActionButton } from '../../../../../../../../ui/forms/action-button';
import { DecisionForm } from '../../../../../../../../ui/forms/decision-form';
import { OutcomeForm } from '../../../../../../../../ui/forms/pipeline-forms';
import { ProposalDetail } from '../../../../../../../../ui/pipeline-view';

export const metadata: Metadata = { title: 'ข้อเสนอ' };

/** One proposal: lines and totals computed by the system, and the next step in its lifecycle. */
export default async function ProposalPage({
  params,
}: {
  readonly params: Promise<{
    readonly tenantId: string;
    readonly brandId: string;
    readonly proposalId: string;
  }>;
}): Promise<ReactNode> {
  const { tenantId, brandId, proposalId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}/pipeline`;
  const here = `${base}/proposals/${proposalId}`;
  const api = await requireApi(here);
  const proposal = await load(here, () => api.pipeline.getProposal(tenantId, brandId, proposalId));

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-semibold text-slate-900">{proposal.title}</h2>
      <ProposalDetail proposal={proposal} />
      <Card title="ขั้นตอนถัดไป">
        {proposal.status === 'draft' ? (
          <ActionButton
            action={submitForApprovalAction.bind(null, 'proposals', tenantId, brandId, proposalId)}
            label="ส่งให้อนุมัติ"
            pendingLabel="กำลังส่ง…"
          />
        ) : proposal.status === 'pending_approval' ? (
          <DecisionForm
            approvalId={proposalId}
            action={decideReviewAction.bind(null, 'proposals', tenantId, brandId, proposalId)}
          />
        ) : proposal.status === 'approved' ? (
          <ActionButton
            action={markSentAction.bind(null, 'proposals', tenantId, brandId, proposalId)}
            label="บันทึกว่าส่งแล้ว"
            pendingLabel="กำลังบันทึก…"
            explanation="ส่งข้อเสนอให้ลูกค้าเอง แล้วกดปุ่มนี้ ระบบไม่ส่งให้"
          />
        ) : proposal.status === 'sent' ? (
          <OutcomeForm
            action={recordProposalOutcomeAction.bind(null, tenantId, brandId, proposalId)}
          />
        ) : (
          <p className="text-sm text-slate-600">ข้อเสนอนี้จบแล้ว</p>
        )}
      </Card>
      <p className="text-sm">
        <Link href={`${base}/deals/${proposal.dealId}`} className="hover:underline">
          ไปที่หน้าดีล
        </Link>
      </p>
    </div>
  );
}
