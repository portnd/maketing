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
import { load, requireApi } from '../../../../../../../server/request';
import { Badge, buttonClass, Card } from '../../../../../../../ui/components';
import {
  contentActionLabel,
  contentAudienceLabel,
  contentChannelLabel,
  contentFormatLabel,
  contentLanguageLabel,
  contentStatusLabel,
  STATUS_TONE,
} from '../../../../../../../ui/content-labels';
import {
  ContentBrief,
  ContentPreview,
  GuardrailFindings,
} from '../../../../../../../ui/content-view';
import { ContentMediaGallery, mediaFolder } from '../../../../../../../ui/content-media';
import { ItemPublishingCard } from '../../../../../../../ui/content-publishing';
import { formatDateTime } from '../../../../../../../ui/format';
import { ActionButton } from '../../../../../../../ui/forms/action-button';
import {
  ContentEditorForm,
  ContentMetricsForm,
  ContentPublishForm,
  ContentReviewForm,
  ContentScheduleForm,
} from '../../../../../../../ui/forms/content-forms';
import { ContentMediaForm } from '../../../../../../../ui/forms/content-media-form';
import { MediaReviewForm } from '../../../../../../../ui/forms/media-review-form';
import { actorLabel } from '../../../../../../../ui/labels';
import { MediaReviewSummary } from '../../../../../../../ui/media-review';

export const metadata: Metadata = { title: 'คอนเทนต์' };

/** Simple transitions, as the console posts them, with the API action each one is. */
const SIMPLE = [
  ['start_draft', 'draft'],
  ['submit', 'submit'],
  ['unschedule', 'unschedule'],
  ['revise', 'revise'],
  ['archive', 'archive'],
] as const;

/**
 * One content item (ADR 0037): its words with the guardrail findings marked, the review for
 * approvers, editing while it is being written, then scheduling, publication and results.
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
  const api = await requireApi(here);
  const [item, files, mediaReview, publishing] = await load(here, () =>
    Promise.all([
      api.getContent(tenantId, brandId, itemId),
      api.contentMedia.itemMedia(tenantId, brandId, itemId),
      api.contentMedia.review(tenantId, brandId, itemId),
      api.contentPublishing.item(tenantId, brandId, itemId),
    ]),
  );
  const can = (action: string) => (item.allowedActions as readonly string[]).includes(action);
  const editable = ['idea', 'draft', 'changes_requested'].includes(item.status);
  const library = editable
    ? await load(here, () => api.contentMedia.library(tenantId, brandId))
    : [];
  const folder = mediaFolder(tenantId, brandId);
  // Nothing to say about a post that a person published, or about a channel the system never uses.
  const postsByItself =
    (item.channel === 'facebook' || item.channel === 'instagram') &&
    (publishing.publication !== undefined || !['published', 'archived'].includes(item.status));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={content} className="text-sm text-slate-500 hover:text-slate-800">
          ← คอนเทนต์
        </Link>
        <Badge tone={STATUS_TONE[item.status]}>{contentStatusLabel(item.status)}</Badge>
        <span className="text-sm text-slate-500">
          {contentFormatLabel(item.format)} · {contentChannelLabel(item.channel)} ·{' '}
          {contentAudienceLabel(item.audience)} · {contentLanguageLabel(item.language)}
          {item.plannedAt === undefined ? '' : ` · วางแผน ${formatDateTime(item.plannedAt)}`}
        </span>
      </div>

      {item.decision?.outcome === 'changes_requested' && item.decision.comment !== undefined ? (
        <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ผู้ตรวจขอให้แก้ไข: {item.decision.comment}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="ตัวอย่างคอนเทนต์">
          <ContentPreview item={item} />
        </Card>
        <Card title="ตรวจคำต้องห้ามและข้อความกำกับ">
          <GuardrailFindings item={item} />
          {editable ? (
            <div className="mt-4">
              <ActionButton
                action={checkContentAction.bind(null, tenantId, brandId, itemId)}
                label="ตรวจอีกครั้ง"
                pendingLabel="กำลังตรวจ…"
              />
            </div>
          ) : null}
        </Card>
      </div>

      <Card title="รูปและวิดีโอ">
        {editable ? (
          <ContentMediaForm
            files={files}
            library={library}
            folder={folder}
            action={setContentMediaAction.bind(null, tenantId, brandId, itemId)}
          />
        ) : (
          <ContentMediaGallery files={files} folder={folder} />
        )}
      </Card>

      {mediaReview.status === 'not_needed' ? null : (
        <Card title="ตรวจคุณภาพสื่อ">
          <div className="space-y-5">
            <MediaReviewSummary review={mediaReview} />
            {editable ? (
              <MediaReviewForm
                hasSound={mediaReview.hasSound}
                action={reviewContentMediaAction.bind(null, tenantId, brandId, itemId)}
              />
            ) : null}
          </div>
        </Card>
      )}

      {postsByItself ? (
        <Card title="โพสต์อัตโนมัติ">
          <ItemPublishingCard
            publishing={publishing}
            notPostedAction={markNotPostedAction.bind(null, tenantId, brandId, itemId)}
          />
        </Card>
      ) : null}

      <Card title="บรีฟและลิงก์ติดตาม">
        <ContentBrief item={item} />
      </Card>

      {can('approve') ? (
        <Card title="ตรวจและอนุมัติ">
          <p className="mb-3 text-sm text-slate-600">
            อ่านเนื้อหา ดูรูปและวิดีโอ และดูจุดที่ระบบไฮไลต์ให้ครบก่อนตัดสินใจ ระบบตรวจได้เฉพาะคำที่โปรไฟล์แบรนด์ระบุ
            ผู้อนุมัติยังต้องดูว่าไม่มีคำกล่าวอ้างทางการแพทย์หรือการรับประกันผลในรูปแบบอื่น
            {item.review === undefined
              ? ''
              : ` · ส่งตรวจโดย${actorLabel(item.review.submittedBy.type)} เมื่อ ${formatDateTime(item.review.submittedAt)}`}
          </p>
          <ContentReviewForm action={reviewContentAction.bind(null, tenantId, brandId, itemId)} />
        </Card>
      ) : null}

      {item.decision?.outcome === 'approved' ? (
        <p className="text-sm text-green-800">
          อนุมัติเมื่อ {formatDateTime(item.decision.at)}
          {item.decision.comment === undefined ? '' : `: ${item.decision.comment}`}
        </p>
      ) : null}

      {can('schedule') || can('publish') ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="ตั้งเวลาเผยแพร่">
            <ContentScheduleForm
              action={scheduleContentAction.bind(null, tenantId, brandId, itemId)}
              plannedAt={item.plannedAt}
            />
          </Card>
          <Card title="เผยแพร่แล้ว">
            <ContentPublishForm
              action={publishContentAction.bind(null, tenantId, brandId, itemId)}
            />
          </Card>
        </div>
      ) : null}

      {item.liveUrl === undefined ? null : (
        <Card title="ผลลัพธ์">
          <p className="mb-3 text-sm">
            เผยแพร่เมื่อ {formatDateTime(item.publishedAt)} ·{' '}
            <a
              href={item.liveUrl}
              rel="noopener noreferrer"
              target="_blank"
              className="text-sky-700 underline"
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
        </Card>
      )}

      {editable ? (
        <Card title="แก้ไข">
          <ContentEditorForm
            action={updateContentAction.bind(null, tenantId, brandId, itemId)}
            item={item}
            submitLabel="บันทึกการแก้ไข"
          />
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {SIMPLE.filter(([action]) => can(action)).map(([action, path]) => (
          <ActionButton
            key={action}
            action={moveContentAction.bind(null, tenantId, brandId, itemId, path)}
            label={contentActionLabel(action)}
            pendingLabel="กำลังบันทึก…"
          />
        ))}
        <Link href={`${content}/calendar`} className={buttonClass('ghost')}>
          ดูในปฏิทิน
        </Link>
      </div>
    </div>
  );
}
