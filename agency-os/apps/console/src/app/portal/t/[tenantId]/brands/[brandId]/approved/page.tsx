import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { inStage } from '../../../../../../../server/content/stages';
import { portalAccess, portalBrandPath } from '../../../../../../../server/portal/access';
import { approvalPath } from '../../../../../../../server/portal/handlers';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { EmptyState } from '../../../../../../../ui/components';
import { mediaFolder } from '../../../../../../../ui/content-media';
import { listLight } from '../../../../../../../ui/piece-page';
import { ReadyFiles } from '../../../../../../../ui/ready-files';
import { RoomLight } from '../../../../../../../ui/room-light';

export const metadata: Metadata = { title: 'อนุมัติแล้ว' };

/** What the client approved, kept to look at again and download (ADR 0055). */
export default async function PortalApprovedPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = portalBrandPath(tenantId, brandId, '/approved');
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seeContent) notFound();
  const api = await requireApi(here);
  const ready = inStage(await load(here, () => api.listContent(tenantId, brandId)), 'ready');
  const folder = mediaFolder(tenantId, brandId);

  return (
    <div className="space-y-6">
      <RoomLight light={listLight(ready, folder)} />
      <div>
        <h2 className="text-3xl font-semibold">อนุมัติแล้ว</h2>
        <p className="mt-1 text-muted">งานที่อนุมัติแล้วเก็บไว้ที่นี่ ดาวน์โหลดไปใช้เองได้</p>
      </div>
      {ready.length === 0 ? (
        <EmptyState>ยังไม่มีงานที่อนุมัติแล้ว</EmptyState>
      ) : (
        <ReadyFiles
          items={ready}
          itemHref={(id) => approvalPath(tenantId, brandId, 'content', id)}
          folder={folder}
        />
      )}
    </div>
  );
}
