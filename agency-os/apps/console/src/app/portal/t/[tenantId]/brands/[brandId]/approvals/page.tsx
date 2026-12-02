import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { portalAccess, portalBrandPath } from '../../../../../../../server/portal/access';
import { pendingApprovals } from '../../../../../../../server/portal/loaders';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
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
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        ไม่มีอะไรเผยแพร่หรือส่งออกไปในนามของคุณจนกว่าจะได้รับอนุมัติ แตะรายการเพื่ออ่านทั้งหมดก่อนตัดสิน
      </p>
      <PendingList
        tenantId={tenantId}
        brandId={brandId}
        pending={pending}
        canDecide={access.approveContent || access.approvePipeline}
      />
    </div>
  );
}
