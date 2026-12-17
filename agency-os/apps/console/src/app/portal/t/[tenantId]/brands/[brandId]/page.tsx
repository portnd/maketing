import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { setPortalKillSwitchAction } from '../../../../../portal-actions';
import { portalAccess, portalBrandPath } from '../../../../../../server/portal/access';
import {
  loadDashboard,
  pendingCount,
  UPCOMING_DAYS,
} from '../../../../../../server/portal/loaders';
import { keyNumbers } from '../../../../../../server/portal/view';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { approvalPath } from '../../../../../../server/portal/handlers';
import { AnomalyList } from '../../../../../../ui/anomaly-list';
import { buttonClass, EmptyState } from '../../../../../../ui/components';
import { PieceGrid } from '../../../../../../ui/content-cards';
import { mediaFolder } from '../../../../../../ui/content-media';
import { formatDate, formatNumber } from '../../../../../../ui/format';
import { KillSwitchForm } from '../../../../../../ui/forms/media-forms';
import { KillSwitchStatus } from '../../../../../../ui/media-view';
import {
  KeyNumbers,
  PipelineSummary,
  SectionCard,
  StatTile,
} from '../../../../../../ui/portal-view';

export const metadata: Metadata = { title: 'ภาพรวม' };

/** How many waiting pieces the home page shows; the approvals page has them all. */
const SHOWN = 4;

/**
 * The brand's home in the portal: what waits for the client first, then last week's key numbers
 * against the week before, upcoming bookings, open anomalies (read-only) and the pipeline headline, each
 * only when the user may see it and the brand uses it (ADR 0056). A holder of media.kill gets the ads kill switch at the top (ADR
 * 0042): the client must always be able to stop its own ads; other readers see it only when the
 * ads are stopped.
 */
export default async function PortalHomePage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = portalBrandPath(tenantId, brandId);
  const access = portalAccess(await membershipOf(tenantId));
  const api = await requireApi(here);
  const { tools } = await load(here, () => api.getBrand(tenantId, brandId));
  const dashboard = await load(here, () =>
    loadDashboard(api, tenantId, brandId, access, tools, new Date()),
  );
  const waiting = pendingCount(dashboard.pending);

  const killSwitch = dashboard.killSwitch;
  const showKillSwitch =
    killSwitch !== undefined &&
    (killSwitch.state === 'stopped' || (access.stopAds && tools.includes('ads')));

  return (
    <div className="space-y-6">
      {killSwitch === undefined || !showKillSwitch ? null : (
        <SectionCard title="สวิตช์หยุดโฆษณา">
          <div className="space-y-3">
            <KillSwitchStatus killSwitch={killSwitch} />
            {access.stopAds ? (
              <KillSwitchForm
                action={setPortalKillSwitchAction.bind(null, tenantId, brandId)}
                killSwitch={killSwitch}
              />
            ) : null}
          </div>
        </SectionCard>
      )}

      {access.seeApprovals ? (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold">
            {waiting === 0 ? 'ไม่มีงานรออนุมัติ' : `มี ${formatNumber(waiting)} ชิ้นรอคุณดู`}
          </h2>
          {dashboard.pending.content.length === 0 ? null : (
            <PieceGrid
              items={dashboard.pending.content.slice(0, SHOWN)}
              itemHref={(id) => approvalPath(tenantId, brandId, 'content', id)}
              folder={mediaFolder(tenantId, brandId)}
              label="งานที่รอคุณดู"
              withStage={false}
            />
          )}
          {waiting === 0 ? (
            <p className="text-slate-600">มีงานใหม่เมื่อไหร่จะขึ้นตรงนี้</p>
          ) : (
            <Link href={`${here}/approvals`} className={buttonClass('primary')}>
              ดูงานที่รออนุมัติทั้งหมด
            </Link>
          )}
        </section>
      ) : null}

      {dashboard.summary === undefined ? null : (
        <SectionCard
          title={`ตัวเลขสำคัญ ${formatDate(dashboard.summary.week.start)} – ${formatDate(dashboard.summary.week.end)}`}
          href={`${here}/reports`}
          linkLabel="ดูรายงานฉบับเต็ม"
        >
          {dashboard.summary.complete ? null : (
            <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              ข้อมูลสัปดาห์นี้ยังไม่ครบ ตัวเลขอาจเปลี่ยนเมื่อดึงข้อมูลครบ
            </p>
          )}
          <KeyNumbers metrics={keyNumbers(dashboard.summary.metrics)} />
        </SectionCard>
      )}

      {dashboard.upcomingBookings === undefined ? null : (
        <div className="grid gap-3 sm:grid-cols-2">
          <StatTile
            label={`การจองใน ${String(UPCOMING_DAYS)} วันข้างหน้า`}
            value={formatNumber(dashboard.upcomingBookings)}
            href={`${here}/bookings`}
            hint="รอยืนยันและยืนยันแล้ว"
          />
        </div>
      )}

      {dashboard.anomalies === undefined ? null : (
        <SectionCard title="สิ่งที่ผิดปกติ" href={`${here}/reports`} linkLabel="ดูในรายงาน">
          {dashboard.anomalies.length === 0 ? (
            <EmptyState>ไม่มีความผิดปกติที่ต้องติดตาม</EmptyState>
          ) : (
            <AnomalyList anomalies={dashboard.anomalies} />
          )}
        </SectionCard>
      )}

      {dashboard.pipeline === undefined ? null : (
        <SectionCard title="ไปป์ไลน์ลูกค้าองค์กร">
          <PipelineSummary rows={dashboard.pipeline} />
        </SectionCard>
      )}
    </div>
  );
}
