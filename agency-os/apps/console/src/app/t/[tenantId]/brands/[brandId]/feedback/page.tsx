import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { createGapTopicAction, moveGapTopicAction } from '../../../../../actions';
import { parseWeekQuery, shiftDate } from '../../../../../../server/feedback/week-query';
import { load, requireApi } from '../../../../../../server/request';
import { buttonClass, Card } from '../../../../../../ui/components';
import { GapDocumentList, TopicBoard, WeeklyGroupList } from '../../../../../../ui/feedback-view';
import { formatDate } from '../../../../../../ui/format';

export const metadata: Metadata = { title: 'ช่องว่างความรู้' };

/**
 * The Feedback Loop's first cycle (ADR 0038): this week's questions the agent could not answer,
 * grouped; the gaps they became; and the drafted documents a person approves into Brand Brain.
 */
export default async function KnowledgeGapsPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const week = parseWeekQuery(await searchParams);
  const base = `/t/${tenantId}/brands/${brandId}/feedback`;
  const here = week === undefined ? base : `${base}?week=${week}`;
  const api = await requireApi(here);
  const [groups, topics, documents] = await Promise.all([
    load(here, () => api.feedback.weeklyGroups(tenantId, brandId, week)),
    load(here, () => api.feedback.listTopics(tenantId, brandId)),
    load(here, () => api.feedback.listDocuments(tenantId, brandId)),
  ]);
  const waiting = documents.filter((document) =>
    ['in_review', 'changes_requested', 'draft'].includes(document.status),
  );

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        คำถามที่แชตหรือทีมตอบไม่ได้จาก Brand Brain ถูกบันทึกแบบไม่ระบุตัวตนและจัดกลุ่มทุกสัปดาห์
        ตั้งกลุ่มเป็นเรื่องที่เอกสารยังขาด ให้แชตร่างเอกสารจากข้อมูลจริงของแบรนด์ แล้วคนอนุมัติก่อนเข้า Brand Brain ทุกครั้ง
      </p>

      <Card
        title={`คำถามที่ตอบไม่ได้ สัปดาห์ ${formatDate(groups.week.start)} – ${formatDate(groups.week.end)}`}
      >
        <nav aria-label="เลือกสัปดาห์" className="mb-4 flex flex-wrap gap-2">
          <Link
            href={`${base}?week=${shiftDate(groups.week.start, -7)}`}
            className={buttonClass('secondary')}
          >
            ← สัปดาห์ก่อน
          </Link>
          <Link href={base} className={buttonClass('ghost')}>
            สัปดาห์นี้
          </Link>
          <Link
            href={`${base}?week=${shiftDate(groups.week.start, 7)}`}
            className={buttonClass('secondary')}
          >
            สัปดาห์ถัดไป →
          </Link>
        </nav>
        <WeeklyGroupList
          week={groups}
          nameAction={createGapTopicAction.bind(null, tenantId, brandId)}
        />
      </Card>

      <Card title="เรื่องที่เอกสารยังขาด">
        <TopicBoard
          topics={topics}
          moveAction={(topicId, move) =>
            moveGapTopicAction.bind(null, tenantId, brandId, topicId, move)
          }
        />
      </Card>

      <Card title="เอกสารที่ร่างไว้">
        <GapDocumentList documents={waiting} documentHref={(id) => `${base}/documents/${id}`} />
      </Card>
    </div>
  );
}
