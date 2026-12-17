import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { countStages, inStage, STAGE_LABEL, STAGES } from '../../../../../server/content/stages';
import { keyNumbers } from '../../../../../server/portal/view';
import { load, membershipOf, requireApi } from '../../../../../server/request';
import { buttonClass, EmptyState } from '../../../../../ui/components';
import { PieceRows } from '../../../../../ui/content-cards';
import { mediaFolder } from '../../../../../ui/content-media';
import { formatDate } from '../../../../../ui/format';
import { KeyNumbers } from '../../../../../ui/portal-view';

export const metadata: Metadata = { title: 'หน้าหลัก' };

/** How many pieces each list on this page shows; the content page has the rest. */
const SHOWN = 6;

/** What waits for whom today (ADR 0056): work first, then last week's numbers. */
export default async function BrandHomePage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}`;
  const [api, { permissions }] = await Promise.all([requireApi(base), membershipOf(tenantId)]);
  const [brand, items, summary] = await load(base, () =>
    Promise.all([
      api.getBrand(tenantId, brandId),
      permissions.includes('content.read') ? api.listContent(tenantId, brandId) : [],
      permissions.includes('analytics.read')
        ? api.weeklySummary(tenantId, brandId, undefined)
        : undefined,
    ]),
  );
  const content = `${base}/content`;
  const folder = mediaFolder(tenantId, brandId);
  const itemHref = (id: string) => `${content}/${id}`;
  const counts = countStages(items);
  const ours = [...inStage(items, 'fix'), ...inStage(items, 'team')];
  const theirs = inStage(items, 'client');

  return (
    <div className="space-y-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl leading-tight font-bold">
            {ours.length === 0 ? 'ไม่มีงานค้างที่ทีมเรา' : `มี ${String(ours.length)} งานรอทีมเรา`}
          </h2>
          <p className="mt-1 text-slate-600">งานคอนเทนต์ของ {brand.name} อยู่ขั้นไหนบ้าง</p>
        </div>
        {permissions.includes('content.write') ? (
          <Link href={`${content}/new`} className={buttonClass('primary')}>
            สั่งผลิตชิ้นใหม่
          </Link>
        ) : null}
      </div>

      <ul
        aria-label="งานในแต่ละขั้น"
        className="grid grid-cols-2 gap-1 overflow-hidden rounded-xl sm:grid-cols-5"
      >
        {STAGES.map((stage) => {
          const hot = stage === 'team' && counts.team > 0;
          return (
            <li key={stage} className="last:col-span-2 sm:last:col-span-1">
              <Link
                href={stage === 'ready' ? `${content}/files` : `${content}?stage=${stage}`}
                className={`block h-full px-4 py-3 focus-visible:-outline-offset-2 ${
                  hot
                    ? 'bg-accent text-white hover:bg-accent-strong'
                    : 'bg-slate-100 text-slate-900 hover:bg-slate-200'
                }`}
              >
                <span className="block text-3xl font-bold tabular-nums">{counts[stage]}</span>
                <span className="block text-sm">{STAGE_LABEL[stage]}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-lg font-semibold">ต้องทำต่อ</h3>
          {ours.length === 0 ? (
            <p className="text-slate-600">ตรวจครบแล้ว</p>
          ) : (
            <PieceRows
              items={ours.slice(0, SHOWN)}
              itemHref={itemHref}
              folder={folder}
              label="งานที่รอทีมเรา"
            />
          )}
        </section>
        <section>
          <h3 className="mb-2 text-lg font-semibold">รอลูกค้าตอบ</h3>
          {theirs.length === 0 ? (
            <p className="text-slate-600">ไม่มีงานค้างที่ลูกค้า</p>
          ) : (
            <PieceRows
              items={theirs.slice(0, SHOWN)}
              itemHref={itemHref}
              folder={folder}
              label="งานที่รอลูกค้า"
            />
          )}
        </section>
      </div>

      {summary === undefined ? null : (
        <section>
          <h3 className="mb-3 text-lg font-semibold">
            ตัวเลขสัปดาห์ {formatDate(summary.week.start)} – {formatDate(summary.week.end)}
          </h3>
          {summary.metrics.length === 0 ? (
            <EmptyState>
              แบรนด์นี้ยังไม่ได้เชื่อมแหล่งข้อมูล{' '}
              <Link href={`${base}/data`} className="font-medium text-accent underline">
                เชื่อม Google หรือ Meta
              </Link>{' '}
              แล้วตัวเลขจะขึ้นตรงนี้
            </EmptyState>
          ) : (
            <KeyNumbers metrics={keyNumbers(summary.metrics)} />
          )}
        </section>
      )}
    </div>
  );
}
