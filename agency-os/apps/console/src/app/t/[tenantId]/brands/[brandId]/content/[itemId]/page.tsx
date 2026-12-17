import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  checkContentAction,
  markNotPostedAction,
  moveContentAction,
  publishContentAction,
  recordContentMetricsAction,
  reviewContentAction,
  reviewContentMediaAction,
  scheduleContentAction,
  setContentMediaAction,
  updateContentAction,
} from '../../../../../../actions';
import { MAX_MEDIA_FILES } from '../../../../../../../server/actions/content-media-handlers';
import { stageOf } from '../../../../../../../server/content/stages';
import { portalBrandPath } from '../../../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { buttonClass } from '../../../../../../../ui/components';
import { StageTag } from '../../../../../../../ui/content-cards';
import {
  contentActionLabel,
  contentAudienceLabel,
  contentChannelLabel,
  contentFormatLabel,
  contentStatusLabel,
} from '../../../../../../../ui/content-labels';
import { mediaFolder } from '../../../../../../../ui/content-media';
import { ItemPublishingCard } from '../../../../../../../ui/content-publishing';
import {
  ContentBrief,
  ContentPreview,
  GuardrailFindings,
} from '../../../../../../../ui/content-view';
import { formatDateTime } from '../../../../../../../ui/format';
import { ActionButton } from '../../../../../../../ui/forms/action-button';
import {
  ContentEditorForm,
  ContentMetricsForm,
  ContentPublishForm,
  ContentScheduleForm,
} from '../../../../../../../ui/forms/content-forms';
import { ContentMediaForm } from '../../../../../../../ui/forms/content-media-form';
import { MediaReviewForm } from '../../../../../../../ui/forms/media-review-form';
import { TeamDecisionForm } from '../../../../../../../ui/forms/team-decision-form';
import { MediaReviewSummary } from '../../../../../../../ui/media-review';
import { TakeAway } from '../../../../../../../ui/ready-files';
import { SetViewer } from '../../../../../../../ui/set-viewer';

export const metadata: Metadata = { title: 'คอนเทนต์' };

/** Moves that take no input, besides submitting, with the API's name for each. */
const SIMPLE = [
  ['unschedule', 'unschedule'],
  ['revise', 'revise'],
  ['archive', 'archive'],
] as const;

/** A part of the page people open when they need it; what matters now is above. */
function Fold({
  title,
  open = false,
  children,
}: {
  readonly title: string;
  readonly open?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <details open={open} className="border-t border-slate-200">
      <summary className="cursor-pointer py-4 text-base font-semibold">{title}</summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}

function Block({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section className="border-t border-slate-200 py-5 first:border-0 first:pt-0">
      <h3 className="mb-2 text-lg font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/**
 * One piece of work (ADR 0037, 0055): its files large on the left; on the right the one thing to
 * do at this step, the caption and what the system checked. Editing, scheduling and results are
 * folded below, open only when the step needs them.
 */
export default async function ContentItemPage({
  params,
}: {
  readonly params: Promise<{
    readonly tenantId: string;
    readonly brandId: string;
    readonly itemId: string;
  }>;
}): Promise<ReactNode> {
  const { tenantId, brandId, itemId } = await params;
  const content = `/t/${tenantId}/brands/${brandId}/content`;
  const here = `${content}/${itemId}`;
  const [api, { permissions }] = await Promise.all([requireApi(here), membershipOf(tenantId)]);
  const [item, files, mediaReview, publishing] = await load(here, () =>
    Promise.all([
      api.getContent(tenantId, brandId, itemId),
      api.contentMedia.itemMedia(tenantId, brandId, itemId),
      api.contentMedia.review(tenantId, brandId, itemId),
      api.contentPublishing.item(tenantId, brandId, itemId),
    ]),
  );
  const can = (action: string) => (item.allowedActions as readonly string[]).includes(action);
  const mayWrite = permissions.includes('content.write');
  const mayApprove = permissions.includes('content.approve');
  const mayPass = permissions.includes('content.review');
  const editable = mayWrite && ['idea', 'draft', 'changes_requested'].includes(item.status);
  const library = editable
    ? await load(here, () => api.contentMedia.library(tenantId, brandId))
    : [];
  const folder = mediaFolder(tenantId, brandId);
  const stage = stageOf(item.status);
  const ready = stage === 'ready';
  // Nothing to say about a post that a person published, or about a channel the system never uses.
  const postsByItself =
    (item.channel === 'facebook' || item.channel === 'instagram') &&
    (publishing.publication !== undefined || !['published', 'archived'].includes(item.status));
  const review = mediaReview.status;
  const decide = (
    <TeamDecisionForm
      action={reviewContentAction.bind(null, tenantId, brandId, itemId)}
      canPass={mayPass && can('pass_to_client')}
      canApprove={mayApprove && can('approve')}
      canSendBack={mayApprove && can('request_changes')}
      needsListening={stage === 'team' && review === 'awaiting_listener'}
      sendBackLabel={stage === 'client' ? 'ดึงกลับมาแก้' : 'ขอให้แก้'}
    />
  );

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={ready ? `${content}/files` : content}
          className="text-sm text-slate-600 underline hover:text-slate-900"
        >
          {ready ? '← ไฟล์พร้อมใช้' : '← งานที่ทำอยู่'}
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h2 className="text-3xl leading-tight font-bold">{item.title}</h2>
          <StageTag status={item.status} />
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {contentFormatLabel(item.format)} · {contentChannelLabel(item.channel)} ·{' '}
          {contentAudienceLabel(item.audience)}
          {item.plannedAt === undefined ? '' : ` · วางแผน ${formatDateTime(item.plannedAt)}`}
        </p>
      </div>

      <div className="grid items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <SetViewer files={files} folder={folder} title={item.title} downloadable={ready} />

        <div>
          {item.decision?.outcome === 'changes_requested' && stage !== 'ready' ? (
            <p role="alert" className="mb-5 rounded-xl bg-red-50 px-4 py-3 text-red-900">
              <b>{item.decision.side === 'client' ? 'ลูกค้าขอให้แก้' : 'ทีมเราขอให้แก้'}</b>
              <br />
              {item.decision.comment}
            </p>
          ) : null}

          {item.status === 'idea' ? (
            <Block title="อยู่ในคิวผลิต">
              <p className="whitespace-pre-line text-slate-700">
                {item.mediaNotes ?? 'ยังไม่ได้บอกรายละเอียด'}
              </p>
              {mayWrite && can('start_draft') ? (
                <div className="mt-4">
                  <ActionButton
                    action={moveContentAction.bind(null, tenantId, brandId, itemId, 'draft')}
                    label="เริ่มทำชิ้นนี้"
                    pendingLabel="กำลังบันทึก…"
                    explanation={
                      files.length === 0
                        ? 'บอก Claude ให้ทำชิ้นนี้ หรือเริ่มทำเองแล้วใส่ไฟล์ด้านล่าง'
                        : 'ใส่ไฟล์แล้ว กดเริ่มทำเพื่อไปขั้นส่งตรวจ'
                    }
                  />
                </div>
              ) : null}
            </Block>
          ) : null}
          {can('submit') && mayWrite ? (
            <Block title={stage === 'fix' ? 'แก้แล้วส่งตรวจใหม่' : 'พร้อมแล้วส่งให้ทีมตรวจ'}>
              <p className="mb-3 text-slate-600">ส่งแล้วจะแก้ไฟล์ไม่ได้จนกว่าจะตรวจเสร็จ</p>
              <ActionButton
                action={moveContentAction.bind(null, tenantId, brandId, itemId, 'submit')}
                label="ส่งตรวจ"
                pendingLabel="กำลังส่ง…"
              />
            </Block>
          ) : null}
          {stage === 'team' ? (
            <Block title="ตัดสินใจ">
              {mayPass || mayApprove ? (
                decide
              ) : (
                <p className="text-slate-600">รอผู้มีสิทธิ์ตรวจของทีมเรา</p>
              )}
            </Block>
          ) : null}
          {stage === 'client' ? (
            <Block title="รอลูกค้าอนุมัติ">
              <p className="mb-3 text-slate-600">
                ลูกค้าเห็นชิ้นนี้แล้ว
                {item.teamPass === undefined
                  ? ''
                  : ` ตั้งแต่ ${formatDateTime(item.teamPass.at)}`}{' '}
                <Link
                  href={portalBrandPath(tenantId, brandId, `/approvals/content/${itemId}`)}
                  className="underline"
                >
                  ดูแบบที่ลูกค้าเห็น
                </Link>
              </p>
              {mayApprove ? decide : null}
            </Block>
          ) : null}
          {ready ? (
            <div className="mb-5 space-y-4">
              <p className="rounded-xl bg-green-50 px-4 py-3 text-green-900">
                <b>{item.decision?.side === 'client' ? 'ลูกค้าอนุมัติแล้ว' : 'อนุมัติแล้ว'}</b>
                {item.decision === undefined ? '' : ` ${formatDateTime(item.decision.at)}`}
                {item.status === 'approved' ? '' : ` · ${contentStatusLabel(item.status)}`}
                {item.decision?.comment === undefined ? null : (
                  <>
                    <br />
                    {item.decision.comment}
                  </>
                )}
              </p>
              <TakeAway item={item} hasFiles={files.length > 0} folder={folder} />
            </div>
          ) : null}

          {item.status === 'idea' && item.body === '' ? null : (
            <Block title="แคปชัน">
              <ContentPreview item={item} captionOnly />
            </Block>
          )}
          <Block title="ผลตรวจ">
            <div className="space-y-4">
              <GuardrailFindings item={item} />
              {editable ? (
                <ActionButton
                  action={checkContentAction.bind(null, tenantId, brandId, itemId)}
                  label="ตรวจคำ"
                  pendingLabel="กำลังตรวจ…"
                  variant="secondary"
                />
              ) : null}
              {review === 'not_needed' ? null : <MediaReviewSummary review={mediaReview} />}
            </div>
          </Block>
        </div>
      </div>

      <div>
        {editable ? (
          <Fold title="ใส่หรือเปลี่ยนรูปและวิดีโอ" open={item.status !== 'idea'}>
            <ContentMediaForm
              files={files}
              library={library}
              folder={folder}
              maxFiles={item.format === 'media_set' ? MAX_MEDIA_FILES.set : MAX_MEDIA_FILES.post}
              action={setContentMediaAction.bind(null, tenantId, brandId, itemId)}
            />
          </Fold>
        ) : null}
        {editable && review !== 'not_needed' ? (
          <Fold title="ตรวจคุณภาพสื่อเอง" open={review === 'missing' || review === 'outdated'}>
            <MediaReviewForm
              hasSound={mediaReview.hasSound}
              action={reviewContentMediaAction.bind(null, tenantId, brandId, itemId)}
            />
          </Fold>
        ) : null}
        {editable ? (
          <Fold title="แก้ข้อความ">
            <ContentEditorForm
              action={updateContentAction.bind(null, tenantId, brandId, itemId)}
              item={item}
              submitLabel="บันทึกการแก้ไข"
            />
          </Fold>
        ) : null}
        {mayWrite && (can('schedule') || can('publish')) ? (
          <Fold title="วันเผยแพร่">
            <div className="grid gap-8 lg:grid-cols-2">
              <section>
                <h4 className="mb-2 font-medium">ตั้งเวลาเผยแพร่</h4>
                <ContentScheduleForm
                  action={scheduleContentAction.bind(null, tenantId, brandId, itemId)}
                  plannedAt={item.plannedAt}
                />
              </section>
              <section>
                <h4 className="mb-2 font-medium">เผยแพร่แล้ว</h4>
                <ContentPublishForm
                  action={publishContentAction.bind(null, tenantId, brandId, itemId)}
                />
              </section>
            </div>
          </Fold>
        ) : null}
        {postsByItself ? (
          <Fold title="โพสต์อัตโนมัติ" open>
            <ItemPublishingCard
              publishing={publishing}
              notPostedAction={markNotPostedAction.bind(null, tenantId, brandId, itemId)}
            />
          </Fold>
        ) : null}
        {item.liveUrl === undefined ? null : (
          <Fold title="ผลลัพธ์" open>
            <p className="mb-3 text-sm">
              เผยแพร่เมื่อ {formatDateTime(item.publishedAt)} ·{' '}
              <a
                href={item.liveUrl}
                rel="noopener noreferrer"
                target="_blank"
                className="text-accent underline"
              >
                ดูโพสต์
              </a>
              {item.metrics === undefined
                ? ''
                : ` · บันทึกผลล่าสุด ${formatDateTime(item.metrics.recordedAt)}`}
            </p>
            <ContentMetricsForm
              action={recordContentMetricsAction.bind(null, tenantId, brandId, itemId)}
              metrics={item.metrics}
            />
          </Fold>
        )}
        <Fold title="บรีฟและลิงก์ติดตาม">
          <ContentBrief item={item} />
        </Fold>
      </div>

      {mayWrite ? (
        <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-5">
          {SIMPLE.filter(([action]) => can(action)).map(([action, path]) => (
            <ActionButton
              key={action}
              action={moveContentAction.bind(null, tenantId, brandId, itemId, path)}
              label={contentActionLabel(action)}
              pendingLabel="กำลังบันทึก…"
              variant="secondary"
            />
          ))}
          <Link href={`${content}/calendar`} className={buttonClass('ghost')}>
            ดูในปฏิทิน
          </Link>
        </div>
      ) : null}
    </div>
  );
}
