import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { reviewPortalItemAction } from '../../../../../../../../portal-actions';
import { portalAccess, portalBrandPath } from '../../../../../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../../../../../server/request';
import { Badge, Card } from '../../../../../../../../../ui/components';
import {
  contentChannelLabel,
  contentFormatLabel,
  contentStatusLabel,
  STATUS_TONE,
} from '../../../../../../../../../ui/content-labels';
import { ContentPreview, GuardrailFindings } from '../../../../../../../../../ui/content-view';
import { ContentMediaGallery, mediaFolder } from '../../../../../../../../../ui/content-media';
import { formatDateTime } from '../../../../../../../../../ui/format';
import { PortalReviewForm } from '../../../../../../../../../ui/forms/portal-review-form';

export const metadata: Metadata = { title: 'ตรวจคอนเทนต์' };

/** One content item for the client to read in full, with the words the check marked, and decide. */
export default async function PortalContentReviewPage({
  params,
}: {
  readonly params: Promise<{
    readonly tenantId: string;
    readonly brandId: string;
    readonly itemId: string;
  }>;
}): Promise<ReactNode> {
  const { tenantId, brandId, itemId } = await params;
  const list = portalBrandPath(tenantId, brandId, '/approvals');
  const here = `${list}/content/${itemId}`;
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seeContent) notFound();
  const api = await requireApi(here);
  const [item, files] = await load(here, () =>
    Promise.all([
      api.getContent(tenantId, brandId, itemId),
      api.contentMedia.itemMedia(tenantId, brandId, itemId),
    ]),
  );
  const open = (item.allowedActions as readonly string[]).includes('approve');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={list} className="text-sm text-slate-500 hover:text-slate-800">
          ← รออนุมัติ
        </Link>
        <Badge tone={STATUS_TONE[item.status]}>{contentStatusLabel(item.status)}</Badge>
        <span className="text-sm text-slate-500">
          {contentFormatLabel(item.format)} · {contentChannelLabel(item.channel)}
          {item.plannedAt === undefined ? '' : ` · วางแผนเผยแพร่ ${formatDateTime(item.plannedAt)}`}
        </span>
      </div>
      <Card title="เนื้อหา">
        <ContentPreview item={item} />
      </Card>
      <Card title="รูปและวิดีโอ">
        <ContentMediaGallery files={files} folder={mediaFolder(tenantId, brandId)} />
      </Card>
      <Card title="คำที่ระบบตรวจพบ">
        <GuardrailFindings item={item} />
      </Card>
      <Card title="การตัดสินใจของคุณ">
        {open && access.approveContent ? (
          <PortalReviewForm
            action={reviewPortalItemAction.bind(null, 'content', tenantId, brandId, itemId)}
            idPrefix={`content-${itemId}`}
            changesHint="จำเป็นเมื่อขอให้แก้ไข บอกให้ชัดว่าต้องเปลี่ยนตรงไหน ทีมงานจะแก้แล้วส่งให้ตรวจอีกครั้ง"
          />
        ) : open ? (
          <p className="text-sm text-slate-600">รอผู้อนุมัติฝั่งลูกค้าตัดสิน บัญชีของคุณดูได้อย่างเดียว</p>
        ) : (
          <p className="text-sm text-slate-600">
            รายการนี้ไม่ได้รออนุมัติแล้ว
            {item.decision === undefined
              ? ''
              : ` · ${item.decision.outcome === 'approved' ? 'อนุมัติ' : 'ขอให้แก้ไข'}เมื่อ ${formatDateTime(item.decision.at)}`}
            {item.decision?.comment === undefined ? '' : `: ${item.decision.comment}`}
          </p>
        )}
      </Card>
    </div>
  );
}
