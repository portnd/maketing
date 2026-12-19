import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  byUrgency,
  countStages,
  inStage,
  STAGE_LABEL,
  STAGES,
} from '../../../../../server/content/stages';
import { keyNumbers } from '../../../../../server/portal/view';
import { load, membershipOf, requireApi } from '../../../../../server/request';
import { buttonClass, EmptyState } from '../../../../../ui/components';
import { PieceRows } from '../../../../../ui/content-cards';
import { mediaFolder } from '../../../../../ui/content-media';
import { formatDate } from '../../../../../ui/format';
import { listLight } from '../../../../../ui/piece-page';
import { KeyNumbers } from '../../../../../ui/portal-view';
import { profileGate, ProfileWaiting } from '../../../../../ui/profile-gate';
import { RoomLight } from '../../../../../ui/room-light';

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
  const [brand, profiles, items, summary] = await load(base, () =>
    Promise.all([
      api.getBrand(tenantId, brandId),
      api.listProfiles(tenantId, brandId),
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
    <div className="space-y-9 pt-3">
      <RoomLight light={listLight(byUrgency(items), folder)} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-4xl font-semibold">
            {ours.length === 0 ? 'วันนี้ไม่มีงานค้าง' : `วันนี้มี ${String(ours.length)} งานรอทีมเรา`}
          </h2>
          <p className="text-muted">งานคอนเทนต์ของ {brand.name} อยู่ขั้นไหนบ้าง</p>
        </div>
        {permissions.includes('content.write') ? (
          <Link href={`${content}/new`} className={buttonClass('primary')}>
            สั่งผลิตชิ้นใหม่
          </Link>
        ) : null}
      </div>

      <ProfileWaiting
        gate={profileGate(profiles)}
        profiles={`${base}/profiles`}
        mayApprove={permissions.includes('brand.profile.approve')}
      />

      <ul aria-label="งานในแต่ละขั้น" className="grid grid-cols-2 gap-1 sm:grid-cols-5">
        {STAGES.map((stage) => {
          const hot = stage === 'team' && counts.team > 0;
          return (
            <li key={stage} className="group/step last:col-span-2 sm:last:col-span-1">
              <Link
                href={stage === 'ready' ? `${content}/files` : `${content}?stage=${stage}`}
                className={`block h-full rounded-xl px-5 py-4 hover:outline-2 hover:-outline-offset-2 hover:outline-ink sm:rounded-none sm:group-first/step:rounded-l-2xl sm:group-last/step:rounded-r-2xl ${
                  hot ? 'bg-accent text-on-accent' : 'bg-panel text-ink'
                }`}
              >
                <span className="block text-[44px] leading-tight font-semibold tabular-nums">
                  {counts[stage]}
                </span>
                <span className="block">{STAGE_LABEL[stage]}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="grid gap-x-9 gap-y-[34px] app:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section>
          <h3 className="mb-2.5 text-xl font-semibold">ต้องทำต่อ</h3>
          {ours.length === 0 ? (
            <p className="text-muted">ตรวจครบแล้ว</p>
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
          <h3 className="mb-2.5 text-xl font-semibold">รอลูกค้าตอบ</h3>
          {theirs.length === 0 ? (
            <p className="text-muted">ไม่มีงานค้างที่ลูกค้า</p>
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
          <h3 className="mb-3 text-xl font-semibold">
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
