import type { ReactNode } from 'react';
import type {
  CampaignMover,
  ChannelMover,
  MetricSummary,
  SourceFreshness,
  WeekPair,
} from '../server/api/client';
import { Badge } from './components';
import { formatAmount, formatChange, formatDate, formatDateTime } from './format';
import { connectionStatusLabel, metricLabel, providerLabel } from './labels';

/**
 * The weekly summary (ADR 0033 §3) as tables. Every figure is the API's own number: the page adds
 * formatting, never arithmetic, so what the team reads is what the client report quotes.
 */

const HEAD = 'py-2 pr-3 font-medium';
const NUMBER = 'py-2 pr-3 text-right tabular-nums';

/** A change in green or red; "-" in grey when there is nothing to compare. */
export function Change({ pct }: { readonly pct: number | undefined }): ReactNode {
  const tone =
    pct === undefined || pct === 0
      ? 'text-slate-500'
      : pct > 0
        ? 'text-emerald-700'
        : 'text-red-700';
  return <span className={tone}>{formatChange(pct)}</span>;
}

export function WeeklyMetricsTable({
  metrics,
}: {
  readonly metrics: readonly MetricSummary[];
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">ตัวชี้วัดรายสัปดาห์</caption>
        <thead className="border-b border-slate-200 text-xs text-slate-500">
          <tr>
            <th scope="col" className={HEAD}>
              ตัวชี้วัด
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              สัปดาห์นี้
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              สัปดาห์ก่อน
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              เทียบสัปดาห์ก่อน
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              เฉลี่ย 4 สัปดาห์
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              เทียบค่าเฉลี่ย
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {metrics.map((row) => (
            <tr key={`${row.metric}\u001f${row.currency ?? ''}`}>
              <th scope="row" className="py-2 pr-3 font-medium text-slate-900">
                {metricLabel(row.metric)}
              </th>
              <td className={NUMBER}>{formatAmount(row.thisWeek, row.currency)}</td>
              <td className={NUMBER}>{formatAmount(row.lastWeek, row.currency)}</td>
              <td className={NUMBER}>
                <Change pct={row.changeVsLastWeekPct} />
              </td>
              <td className={NUMBER}>{formatAmount(row.fourWeekAverage, row.currency)}</td>
              <td className={NUMBER}>
                <Change pct={row.changeVsAveragePct} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "120 (สัปดาห์ก่อน 100, +20%)" in one cell. */
function PairCell({
  pair,
  currency,
}: {
  readonly pair: WeekPair;
  readonly currency?: string;
}): ReactNode {
  return (
    <td className={NUMBER}>
      <span className="block">{formatAmount(pair.thisWeek, currency)}</span>
      <span className="block text-xs text-slate-500">
        จาก {formatAmount(pair.lastWeek, currency)} · <Change pct={pair.changePct} />
      </span>
    </td>
  );
}

export function ChannelMoversTable({
  channels,
}: {
  readonly channels: readonly ChannelMover[];
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">ช่องทางที่เปลี่ยนมากที่สุด</caption>
        <thead className="border-b border-slate-200 text-xs text-slate-500">
          <tr>
            <th scope="col" className={HEAD}>
              ช่องทาง (GA4)
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              เซสชัน
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              Key events
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              รายได้
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {channels.map((row) => (
            <tr key={`${row.channel}\u001f${row.currency}`}>
              <th scope="row" className="py-2 pr-3 font-medium break-words text-slate-900">
                {row.channel}
              </th>
              <PairCell pair={row.sessions} />
              <PairCell pair={row.keyEvents} />
              <PairCell pair={row.revenueMinor} currency={row.currency} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CampaignMoversTable({
  campaigns,
}: {
  readonly campaigns: readonly CampaignMover[];
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">แคมเปญ Meta ที่เปลี่ยนมากที่สุด</caption>
        <thead className="border-b border-slate-200 text-xs text-slate-500">
          <tr>
            <th scope="col" className={HEAD}>
              แคมเปญ (Meta)
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              ค่าโฆษณา
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              ลีด
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              การซื้อ
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {campaigns.map((row) => (
            <tr key={`${row.adAccount}\u001f${row.campaignId}\u001f${row.currency}`}>
              <th scope="row" className="py-2 pr-3 font-medium break-words text-slate-900">
                {row.campaignName}
                <span className="block text-xs font-normal text-slate-500">{row.adAccount}</span>
              </th>
              <PairCell pair={row.spendMinor} currency={row.currency} />
              <PairCell pair={row.leads} />
              <PairCell pair={row.purchases} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Each source with how far its data goes, flagged when it stops before the week's end. */
export function FreshnessList({
  freshness,
}: {
  readonly freshness: readonly SourceFreshness[];
}): ReactNode {
  return (
    <ul className="flex flex-wrap gap-2">
      {freshness.map((source) => (
        <li
          key={`${source.provider}\u001f${source.account}`}
          className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm"
          title={`ซิงก์ล่าสุด ${formatDateTime(source.lastSyncedAt)}`}
        >
          <span className="font-medium">{providerLabel(source.provider)}</span>
          <span className="text-xs break-all text-slate-500">{source.account}</span>
          {source.status === 'active' ? null : (
            <Badge tone="neutral">{connectionStatusLabel(source.status)}</Badge>
          )}
          <Badge tone={source.lagging ? 'warning' : 'success'}>
            {source.syncedThrough === undefined
              ? 'ยังไม่มีข้อมูล'
              : `ข้อมูลถึง ${formatDate(source.syncedThrough)}`}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
