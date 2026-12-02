import type { Metadata } from 'next';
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
import { AnomalyList } from '../../../../../../ui/anomaly-list';
import { EmptyState } from '../../../../../../ui/components';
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

/**
 * The brand's home in the portal: last week's key numbers against the week before, what waits
 * for the client, upcoming bookings, open anomalies (read-only) and the pipeline headline, each
 * only when the user may see it. A holder of media.kill gets the ads kill switch at the top (ADR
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
  const dashboard = await load(here, () =>
    loadDashboard(api, tenantId, brandId, access, new Date()),
  );
  const waiting = pendingCount(dashboard.pending);

  const killSwitch = dashboard.killSwitch;
  const showKillSwitch =
    killSwitch !== undefined && (access.stopAds || killSwitch.state === 'stopped');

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

      <div className="grid gap-3 sm:grid-cols-2">
        {access.seeApprovals ? (
          <StatTile
            label="งานรออนุมัติ"
            value={formatNumber(waiting)}
            href={`${here}/approvals`}
            hint={waiting === 0 ? 'ไม่มีงานค้าง' : 'แตะเพื่อดูและตัดสิน'}
          />
        ) : null}
        {dashboard.upcomingBookings === undefined ? null : (
          <StatTile
            label={`การจองใน ${String(UPCOMING_DAYS)} วันข้างหน้า`}
            value={formatNumber(dashboard.upcomingBookings)}
            href={`${here}/bookings`}
            hint="รอยืนยันและยืนยันแล้ว"
          />
        )}
      </div>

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
