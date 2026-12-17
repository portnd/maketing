import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { portalAccess, portalBrandPath } from '../../../../../../../server/portal/access';
import { approvalPath } from '../../../../../../../server/portal/handlers';
import { pendingApprovals, pendingCount } from '../../../../../../../server/portal/loaders';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { EmptyState } from '../../../../../../../ui/components';
import { PieceGrid } from '../../../../../../../ui/content-cards';
import { mediaFolder } from '../../../../../../../ui/content-media';
import { PendingList } from '../../../../../../../ui/portal-view';

export const metadata: Metadata = { title: 'รออนุมัติ' };

/** Content, outreach and proposals waiting for the client's sign-off, oldest first. */
export default async function PortalApprovalsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = portalBrandPath(tenantId, brandId, '/approvals');
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seeApprovals) notFound();
  const api = await requireApi(here);
  const pending = await load(here, () => pendingApprovals(api, tenantId, brandId, access));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">รออนุมัติ</h2>
        <p className="mt-1 text-slate-600">
          {access.approveContent || access.approvePipeline
            ? 'กดเข้าไปดูทีละชิ้น ชอบแล้วกดอนุมัติ หรือบอกจุดที่อยากให้แก้ งานจะยังไม่ถูกนำไปใช้จนกว่าคุณจะอนุมัติ'
            : 'บัญชีของคุณดูได้อย่างเดียว ผู้อนุมัติฝั่งลูกค้าเป็นผู้ตัดสิน'}
        </p>
      </div>
      {pendingCount(pending) === 0 ? <EmptyState>ไม่มีงานรออนุมัติ</EmptyState> : null}
      {pending.content.length === 0 ? null : (
        <PieceGrid
          items={pending.content}
          itemHref={(id) => approvalPath(tenantId, brandId, 'content', id)}
          folder={mediaFolder(tenantId, brandId)}
          label="คอนเทนต์ที่รออนุมัติ"
          withStage={false}
        />
      )}
      <PendingList tenantId={tenantId} brandId={brandId} pending={pending} />
    </div>
  );
}
