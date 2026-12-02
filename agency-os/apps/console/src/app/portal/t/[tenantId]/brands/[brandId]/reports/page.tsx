import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { portalAccess, portalBrandPath } from '../../../../../../../server/portal/access';
import { dailyRange } from '../../../../../../../server/portal/view';
import { nextWeekStart, reportsView } from '../../../../../../../server/reports/view';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { AnomalyList } from '../../../../../../../ui/anomaly-list';
import { Button, buttonClass, EmptyState, INPUT_CLASS } from '../../../../../../../ui/components';
import { formatDate } from '../../../../../../../ui/format';
import { SectionCard } from '../../../../../../../ui/portal-view';
import {
  CampaignMoversTable,
  ChannelMoversTable,
  WeeklyMetricsTable,
} from '../../../../../../../ui/weekly-report';

export const metadata: Metadata = { title: 'รายงาน' };

/**
 * The weekly summary as the client reads it (week by week), open anomalies read-only, and the
 * downloads: this week's summary and the daily figures for a chosen range, as CSV.
 */
export default async function PortalReportsPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = portalBrandPath(tenantId, brandId, '/reports');
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seeReports) notFound();
  const now = new Date();
  const shown = reportsView(await searchParams, now);
  const here = shown.weekStart === undefined ? base : `${base}?week=${shown.weekStart}`;
  const api = await requireApi(here);
  const [summary, anomalies] = await load(here, () =>
    Promise.all([
      api.weeklySummary(tenantId, brandId, shown.weekStart),
      api.listAnomalies(tenantId, brandId, 'open'),
    ]),
  );
  const next = nextWeekStart(summary.week.start, now);
  const range = dailyRange({}, now);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`${base}?week=${summary.previousWeek.start}`}
          className={buttonClass('secondary')}
        >
          ← สัปดาห์ก่อน
        </Link>
        {next === undefined ? null : (
          <Link href={`${base}?week=${next}`} className={buttonClass('secondary')}>
            สัปดาห์ถัดไป →
          </Link>
        )}
        <span className="text-sm text-slate-700">
          {formatDate(summary.week.start)} – {formatDate(summary.week.end)}
        </span>
      </div>

      <SectionCard title="สรุปรายสัปดาห์">
        <div className="space-y-4">
          {summary.complete ? null : (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              ข้อมูลสัปดาห์นี้ยังไม่ครบ ตัวเลขอาจเปลี่ยนเมื่อดึงข้อมูลครบ
            </p>
          )}
          {summary.metrics.length === 0 ? (
            <EmptyState>ยังไม่มีตัวเลขของสัปดาห์นี้ ทีมงานกำลังเชื่อมแหล่งข้อมูลให้</EmptyState>
          ) : (
            <WeeklyMetricsTable metrics={summary.metrics} />
          )}
          <a
            href={`${base}/export/weekly?week=${summary.week.start}`}
            className={buttonClass('secondary')}
            download
          >
            ดาวน์โหลดสรุปสัปดาห์นี้ (CSV)
          </a>
        </div>
      </SectionCard>

      {summary.channels.length === 0 ? null : (
        <SectionCard title="ช่องทางที่เปลี่ยนมากที่สุด">
          <ChannelMoversTable channels={summary.channels} />
        </SectionCard>
      )}
      {summary.campaigns.length === 0 ? null : (
        <SectionCard title="แคมเปญที่เปลี่ยนมากที่สุด">
          <CampaignMoversTable campaigns={summary.campaigns} />
        </SectionCard>
      )}

      <SectionCard title="สิ่งที่ผิดปกติ">
        {anomalies.length === 0 ? (
          <EmptyState>ไม่มีความผิดปกติที่ต้องติดตาม</EmptyState>
        ) : (
          <AnomalyList anomalies={anomalies} />
        )}
      </SectionCard>

      <SectionCard title="ตัวเลขรายวัน">
        <form
          action={`${base}/export/daily`}
          method="get"
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <div className="space-y-1">
            <label htmlFor="daily-from" className="block text-sm font-medium text-slate-800">
              ตั้งแต่วันที่
            </label>
            <input
              id="daily-from"
              name="from"
              type="date"
              defaultValue={range.from}
              max={range.to}
              required
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="daily-to" className="block text-sm font-medium text-slate-800">
              ถึงวันที่
            </label>
            <input
              id="daily-to"
              name="to"
              type="date"
              defaultValue={range.to}
              required
              className={INPUT_CLASS}
            />
          </div>
          <Button type="submit" variant="secondary">
            ดาวน์โหลดตัวเลขรายวัน (CSV)
          </Button>
        </form>
        <p className="mt-2 text-xs text-slate-500">
          คลิกและการแสดงผลจาก Google Search, เซสชัน, key events และรายได้จาก GA4 วันละหนึ่งแถว เลือกได้สูงสุด
          366 วัน
        </p>
      </SectionCard>
    </div>
  );
}
