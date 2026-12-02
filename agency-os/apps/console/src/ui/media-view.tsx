import Link from 'next/link';
import type { ReactNode } from 'react';
import type {
  BudgetChange,
  BudgetProposal,
  CurrencyProjection,
  KillSwitch,
  MediaPerformance,
  PeriodMetrics,
  Trend,
} from '../server/api/media-client';
import { Badge, EmptyState } from './components';
import { formatAmount, formatDate, formatDateTime, formatNumber } from './format';
import {
  ADS_MANAGER_NOTE,
  formatBasisPointChange,
  formatRoas,
  killSwitchReasonLabel,
  killSwitchStateLabel,
  PROPOSAL_TONE,
  proposalStatusLabel,
} from './media-labels';

/**
 * Media Engine L1's screens (ADR 0042): the campaign performance view, the kill switch state and
 * budget proposals with the numbers they cite. Campaign names come from Meta and rationales from
 * a person or a chat: they are rendered as text, never as HTML. Nothing here reaches an ad
 * platform.
 */

const TH = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-slate-500';
const TD = 'px-3 py-2 text-sm text-slate-800';
const NUM = `${TD} text-right tabular-nums`;

function cpl(metrics: PeriodMetrics, currency: string): string {
  return metrics.cplMinor === null ? '-' : formatAmount(metrics.cplMinor, currency);
}

/** The kill switch's state, who changed it and why, with the Ads Manager note. */
export function KillSwitchStatus({ killSwitch }: { readonly killSwitch: KillSwitch }): ReactNode {
  const stopped = killSwitch.state === 'stopped';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={stopped ? 'danger' : 'success'}>
          {killSwitchStateLabel(killSwitch.state)}
        </Badge>
        {killSwitch.reason === undefined ? null : (
          <span className="text-sm text-slate-600">
            {`เหตุผล: ${killSwitchReasonLabel(killSwitch.reason)}`}
            {killSwitch.changedAt === undefined
              ? ''
              : ` · เมื่อ ${formatDateTime(killSwitch.changedAt)}`}
          </span>
        )}
      </div>
      <p
        role={stopped ? 'alert' : undefined}
        className={`rounded-md px-3 py-2 text-sm ${stopped ? 'bg-red-50 text-red-900' : 'bg-amber-50 text-amber-900'}`}
      >
        {ADS_MANAGER_NOTE}
      </p>
    </div>
  );
}

function TrendCell({ trend, field }: { readonly trend: Trend; readonly field: keyof Trend }) {
  return <td className={NUM}>{formatBasisPointChange(trend[field])}</td>;
}

/**
 * Spend, leads, purchases, CPL and ROAS per campaign for the window, with the change against the
 * window before; totals per currency below.
 */
export function PerformanceTable({ view }: { readonly view: MediaPerformance }): ReactNode {
  if (view.campaigns.length === 0) {
    return <EmptyState>ยังไม่มีข้อมูลโฆษณา Meta ในช่วงนี้</EmptyState>;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        {`${formatDate(view.current.from)} – ${formatDate(view.current.to)} เทียบกับ ${formatDate(view.previous.from)} – ${formatDate(view.previous.to)} · CPL = งบ ÷ ลีด, ROAS = ยอดซื้อ ÷ งบ`}
      </p>
      {view.complete ? null : (
        <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ข้อมูลช่วงนี้ยังไม่ครบ ตัวเลขอาจเปลี่ยน และระบบจะไม่รับข้อเสนองบจนกว่าข้อมูลจะครบ
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th scope="col" className={TH}>
                แคมเปญ
              </th>
              <th scope="col" className={`${TH} text-right`}>
                งบที่ใช้
              </th>
              <th scope="col" className={`${TH} text-right`}>
                เทียบช่วงก่อน
              </th>
              <th scope="col" className={`${TH} text-right`}>
                ลีด
              </th>
              <th scope="col" className={`${TH} text-right`}>
                ซื้อ
              </th>
              <th scope="col" className={`${TH} text-right`}>
                CPL
              </th>
              <th scope="col" className={`${TH} text-right`}>
                CPL เทียบช่วงก่อน
              </th>
              <th scope="col" className={`${TH} text-right`}>
                ROAS
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {view.campaigns.map((campaign) => (
              <tr key={`${campaign.campaignId}-${campaign.currency}`}>
                <td className={TD}>
                  <div className="font-medium">{campaign.campaignName}</div>
                  <div className="text-xs text-slate-500">
                    {campaign.campaignId}
                    {campaign.automationAllowed ? ' · อยู่ในรายการที่อนุญาต' : ''}
                  </div>
                </td>
                <td className={NUM}>
                  {formatAmount(campaign.current.spendMinor, campaign.currency)}
                </td>
                <TrendCell trend={campaign.trend} field="spendBp" />
                <td className={NUM}>{formatNumber(campaign.current.leads)}</td>
                <td className={NUM}>{formatNumber(campaign.current.purchases)}</td>
                <td className={NUM}>{cpl(campaign.current, campaign.currency)}</td>
                <TrendCell trend={campaign.trend} field="cplBp" />
                <td className={NUM}>{formatRoas(campaign.current.roasBp)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-slate-200">
            {view.currencies.map((total) => (
              <tr key={total.currency}>
                <th scope="row" className={`${TD} text-left font-semibold`}>
                  {`รวม ${total.currency} · เดือนนี้ใช้ไป ${formatAmount(total.monthToDateSpendMinor, total.currency)}`}
                </th>
                <td className={NUM}>{formatAmount(total.current.spendMinor, total.currency)}</td>
                <TrendCell trend={total.trend} field="spendBp" />
                <td className={NUM}>{formatNumber(total.current.leads)}</td>
                <td className={NUM}>{formatNumber(total.current.purchases)}</td>
                <td className={NUM}>{cpl(total.current, total.currency)}</td>
                <TrendCell trend={total.trend} field="cplBp" />
                <td className={NUM}>{formatRoas(total.current.roasBp)}</td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/** Proposals newest first, each linking to its page. */
export function ProposalList({
  proposals,
  proposalHref,
}: {
  readonly proposals: readonly BudgetProposal[];
  readonly proposalHref: (id: string) => string;
}): ReactNode {
  if (proposals.length === 0) {
    return <EmptyState>ยังไม่มีข้อเสนอปรับงบ ให้แชตร่างจากตัวเลขในตารางด้านบน</EmptyState>;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {proposals.map((proposal) => (
        <li key={proposal.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div>
            <Link
              href={proposalHref(proposal.id)}
              className="font-medium text-slate-900 hover:underline"
            >
              {`ปรับงบ ${String(proposal.changes.length)} แคมเปญ`}
            </Link>
            <p className="text-xs text-slate-500">
              {`ข้อมูล ${String(proposal.windowDays)} วันถึง ${formatDate(proposal.asOf)} · สร้างเมื่อ ${formatDateTime(proposal.createdAt)}`}
            </p>
          </div>
          <Badge tone={PROPOSAL_TONE[proposal.status] ?? 'neutral'}>
            {proposalStatusLabel(proposal.status)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function CitedNumbers({ change }: { readonly change: BudgetChange }): ReactNode {
  const cited = change.cited;
  if (cited === null) return <span className="text-xs text-slate-500">ไม่มีตัวเลขอ้างอิง</span>;
  return (
    <dl className="grid grid-cols-2 gap-x-3 text-xs text-slate-600">
      <dt>งบที่ใช้</dt>
      <dd className="tabular-nums">
        {`${formatAmount(cited.current.spendMinor, cited.currency)} (${formatBasisPointChange(cited.trend.spendBp)})`}
      </dd>
      <dt>ลีด</dt>
      <dd className="tabular-nums">
        {`${formatNumber(cited.current.leads)} (${formatBasisPointChange(cited.trend.leadsBp)})`}
      </dd>
      <dt>ซื้อ</dt>
      <dd className="tabular-nums">{formatNumber(cited.current.purchases)}</dd>
      <dt>CPL</dt>
      <dd className="tabular-nums">
        {`${cpl(cited.current, cited.currency)} (${formatBasisPointChange(cited.trend.cplBp)})`}
      </dd>
      <dt>ROAS</dt>
      <dd className="tabular-nums">{formatRoas(cited.current.roasBp)}</dd>
      <dt>เฉลี่ยต่อวัน</dt>
      <dd className="tabular-nums">{formatAmount(cited.averageDailySpendMinor, cited.currency)}</dd>
    </dl>
  );
}

/** Each campaign's change: the budget a person read, the proposed one, and the numbers cited. */
export function ProposalChanges({
  changes,
}: {
  readonly changes: readonly BudgetChange[];
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">
        <thead>
          <tr>
            <th scope="col" className={TH}>
              แคมเปญ
            </th>
            <th scope="col" className={`${TH} text-right`}>
              งบต่อวันตอนนี้
            </th>
            <th scope="col" className={`${TH} text-right`}>
              เสนอใหม่
            </th>
            <th scope="col" className={`${TH} text-right`}>
              ต่างกัน
            </th>
            <th scope="col" className={TH}>
              ตัวเลขที่อ้างอิง
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {changes.map((change) => (
            <tr key={change.campaignId}>
              <td className={TD}>
                <div className="font-medium">{change.campaignName}</div>
                <div className="text-xs text-slate-500">{change.campaignId}</div>
              </td>
              <td className={NUM}>
                {formatAmount(change.currentDailyBudgetMinor, change.currency)}
              </td>
              <td className={NUM}>
                {formatAmount(change.proposedDailyBudgetMinor, change.currency)}
              </td>
              <td className={NUM}>
                {`${change.deltaMinor > 0 ? '+' : ''}${formatAmount(change.deltaMinor, change.currency)} (${formatBasisPointChange(change.changeBp)})`}
              </td>
              <td className={TD}>
                <CitedNumbers change={change} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function capCell(value: number, cap: number | null, currency: string): string {
  return cap === null
    ? formatAmount(value, currency)
    : `${formatAmount(value, currency)} / ${formatAmount(cap, currency)}`;
}

/** Projected daily and monthly spend per currency against its caps. */
export function ProjectionTable({
  projections,
}: {
  readonly projections: readonly CurrencyProjection[];
}): ReactNode {
  if (projections.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm text-slate-700">
      {projections.map((projection) => (
        <li key={projection.currency}>
          {`${projection.currency}: งบรายวันหลังปรับ ${capCell(projection.projectedDailyMinor, projection.dailyCapMinor, projection.currency)} · ประมาณการทั้งเดือน ${capCell(projection.projectedMonthlyMinor, projection.monthlyCapMinor, projection.currency)} (เหลือ ${String(projection.remainingDays)} วัน)`}
        </li>
      ))}
    </ul>
  );
}
