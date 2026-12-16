import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { createContentAction } from '../../../../../actions';
import { recentWindow } from '../../../../../../server/content/calendar-query';
import { load, requireApi } from '../../../../../../server/request';
import { buttonClass, Card } from '../../../../../../ui/components';
import {
  ContentArchive,
  ContentBoard,
  ContentSummaryTable,
} from '../../../../../../ui/content-view';
import { PostingProblems } from '../../../../../../ui/content-publishing';
import { ContentEditorForm } from '../../../../../../ui/forms/content-forms';

export const metadata: Metadata = { title: 'คอนเทนต์' };

/**
 * The Content Engine board (ADR 0037): every item by status, a form for a new idea or draft and
 * the last 90 days' results. AI drafts arrive here from Claude over MCP; a person approves each.
 */
export default async function ContentBoardPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const archived = (await searchParams)['status'] === 'archived';
  const base = `/t/${tenantId}/brands/${brandId}/content`;
  const api = await requireApi(base);
  const window = recentWindow(new Date(), 90);
  const [items, summary, channels] = await Promise.all([
    load(base, () => api.listContent(tenantId, brandId, archived ? 'archived' : undefined)),
    load(base, () => api.contentSummary(tenantId, brandId, window.from, window.to)),
    load(base, () => api.contentPublishing.channels(tenantId, brandId)),
  ]);
  if (archived) {
    return (
      <Card title="คอนเทนต์ในคลัง">
        <ContentArchive items={items} itemHref={(id) => `${base}/${id}`} />
        <Link href={base} className={`${buttonClass('secondary')} mt-4`}>
          กลับไปที่บอร์ด
        </Link>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm text-slate-600">
          คอนเทนต์ทุกชิ้นต้องผ่านการตรวจโดยคนก่อนเผยแพร่
          ระบบตรวจคำต้องห้ามและข้อความกำกับจากโปรไฟล์แบรนด์ฉบับที่อนุมัติให้ทุกครั้งที่ส่งตรวจ
        </p>
        <div className="flex gap-2">
          <Link href={`${base}/calendar`} className={buttonClass('secondary')}>
            ปฏิทิน
          </Link>
          <Link href={`${base}/channels`} className={buttonClass('secondary')}>
            โพสต์อัตโนมัติ
          </Link>
          <Link href={`${base}?status=archived`} className={buttonClass('ghost')}>
            คลัง
          </Link>
        </div>
      </div>
      {channels.problems.length === 0 ? null : (
        <Card title="โพสต์ที่ต้องดู">
          <PostingProblems problems={channels.problems} itemHref={(id) => `${base}/${id}`} />
        </Card>
      )}
      <ContentBoard items={items} itemHref={(id) => `${base}/${id}`} />
      <Card title="ผลลัพธ์ 90 วันล่าสุด">
        <ContentSummaryTable rows={summary} />
      </Card>
      <Card title="สร้างคอนเทนต์ใหม่">
        <ContentEditorForm
          action={createContentAction.bind(null, tenantId, brandId)}
          submitLabel="บันทึก"
        />
      </Card>
    </div>
  );
}
