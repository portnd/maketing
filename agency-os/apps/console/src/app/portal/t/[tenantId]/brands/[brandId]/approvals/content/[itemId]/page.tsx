import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { reviewPortalItemAction } from '../../../../../../../../portal-actions';
import { stageOf } from '../../../../../../../../../server/content/stages';
import { portalAccess, portalBrandPath } from '../../../../../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../../../../../server/request';
import { StageTag } from '../../../../../../../../../ui/content-cards';
import {
  contentChannelLabel,
  contentFormatLabel,
} from '../../../../../../../../../ui/content-labels';
import { mediaFolder } from '../../../../../../../../../ui/content-media';
import { ContentPreview, GuardrailFindings } from '../../../../../../../../../ui/content-view';
import { formatDateTime } from '../../../../../../../../../ui/format';
import { PortalReviewForm } from '../../../../../../../../../ui/forms/portal-review-form';
import { TakeAway } from '../../../../../../../../../ui/ready-files';
import { SetViewer } from '../../../../../../../../../ui/set-viewer';

export const metadata: Metadata = { title: 'ตรวจคอนเทนต์' };

/**
 * One piece for the client (ADR 0055): its files large, the decision beside them, then the caption.
 * What the word check found is shown only when it found something.
 */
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
  const ready = stageOf(item.status) === 'ready';
  const folder = mediaFolder(tenantId, brandId);
  const check = item.guardrailCheck;
  const flagged =
    check !== undefined && check.findings.length + check.missingDisclaimers.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={ready ? portalBrandPath(tenantId, brandId, '/approved') : list}
          className="text-sm text-slate-600 underline hover:text-slate-900"
        >
          {ready ? '← อนุมัติแล้ว' : '← รออนุมัติ'}
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h2 className="text-2xl leading-tight font-bold">{item.title}</h2>
          <StageTag status={item.status} forClient />
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {contentFormatLabel(item.format)} · {contentChannelLabel(item.channel)}
          {item.plannedAt === undefined ? '' : ` · วางแผนเผยแพร่ ${formatDateTime(item.plannedAt)}`}
        </p>
      </div>

      <div className="grid items-start gap-x-9 gap-y-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <SetViewer files={files} folder={folder} title={item.title} downloadable={ready} />
        <div className="space-y-7">
          {open && access.approveContent ? (
            <section>
              <h3 className="mb-2 text-lg font-semibold">ชิ้นนี้โอเคไหม</h3>
              <PortalReviewForm
                action={reviewPortalItemAction.bind(null, 'content', tenantId, brandId, itemId)}
                idPrefix={`content-${itemId}`}
                approveLabel={files.length > 1 ? 'อนุมัติทั้งชุด' : 'อนุมัติ'}
                changesHint="ถ้าอยากให้แก้ บอกจุดที่ต้องแก้ เช่น ราคาในภาพที่ 4 ทีมงานจะแก้แล้วส่งให้ดูอีกครั้ง"
              />
            </section>
          ) : open ? (
            <p className="text-slate-600">รอผู้อนุมัติฝั่งลูกค้าตัดสิน บัญชีของคุณดูได้อย่างเดียว</p>
          ) : (
            <div className="space-y-4">
              <p
                className={`rounded-xl px-4 py-3 ${ready ? 'bg-green-50 text-green-900' : 'bg-slate-100'}`}
              >
                {ready ? <b>อนุมัติแล้ว</b> : 'รายการนี้ไม่ได้รออนุมัติแล้ว'}
                {item.decision === undefined ? '' : ` ${formatDateTime(item.decision.at)}`}
                {item.decision?.comment === undefined ? null : (
                  <>
                    <br />
                    {item.decision.comment}
                  </>
                )}
              </p>
              {ready ? <TakeAway item={item} hasFiles={files.length > 0} folder={folder} /> : null}
            </div>
          )}
          <section className="border-t border-slate-200 pt-5">
            <h3 className="mb-2 text-lg font-semibold">แคปชัน</h3>
            <ContentPreview item={item} captionOnly />
          </section>
          {flagged ? (
            <section className="border-t border-slate-200 pt-5">
              <h3 className="mb-2 text-lg font-semibold">คำที่ระบบอยากให้ดู</h3>
              <GuardrailFindings item={item} />
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
