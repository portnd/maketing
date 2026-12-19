import type { ReactNode } from 'react';
import type { CampaignMover, ChannelMover, MetricSummary, WeekPair } from '../server/api/client';
import { EmptyState, ICON, Icon } from './components';
import { formatAmount, formatChange } from './format';
import {
  barLength,
  changeLook,
  channelName,
  CLIENT_METRIC,
  tileColumns,
  upIsGood,
  worthShowing,
} from './report-look';

/**
 * The weekly report as the shop owner reads it (ADR 0057): one tile per figure with its change in
 * words, where the visitors came from as bars, and the ads that moved. Every number is the API's.
 */

const TONE = { ok: 'text-ok', bad: 'text-bad', plain: 'text-muted' } as const;

/** "▲ เพิ่มขึ้น +41.8%": an arrow and a word with the colour, never the colour alone. */
export function ChangeLine({
  pct,
  good,
  small = false,
}: {
  readonly pct: number | undefined;
  readonly good: boolean | undefined;
  readonly small?: boolean;
}): ReactNode {
  const look = changeLook(pct, good);
  return (
    <span
      className={`inline-flex items-center gap-1 font-semibold ${small ? 'text-xs' : 'text-sm'} ${TONE[look.tone]}`}
    >
      {look.way === 'flat' ? null : (
        <Icon
          path={look.way === 'up' ? ICON.up : ICON.down}
          className={small ? 'size-3.5' : 'size-4'}
        />
      )}
      {look.word}
      {look.way === 'flat' ? null : (
        <span className="tabular-nums">{formatChange(pct).replace(/^[+-]/, '')}</span>
      )}
    </span>
  );
}

export function MetricTiles({
  metrics,
}: {
  readonly metrics: readonly MetricSummary[];
}): ReactNode {
  const shown = metrics.filter(worthShowing);
  if (shown.length === 0) {
    return <EmptyState>ยังไม่มีตัวเลขของสัปดาห์นี้</EmptyState>;
  }
  return (
    <ul
      className={`grid gap-3 sm:grid-cols-2 ${tileColumns(shown.length) === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}
    >
      {shown.map((row) => {
        const words = CLIENT_METRIC[row.metric];
        return (
          <li
            key={`${row.metric}\u001f${row.currency ?? ''}`}
            className="flex flex-col gap-2 rounded-2xl border border-line bg-panel p-5"
          >
            <h4 className="font-medium text-ink">{words.label}</h4>
            <p className="text-4xl font-semibold tracking-tight tabular-nums">
              {formatAmount(row.thisWeek, row.currency)}
            </p>
            <p>
              <ChangeLine pct={row.changeVsLastWeekPct} good={upIsGood(row.metric)} />{' '}
              <span className="text-sm text-muted">จากสัปดาห์ก่อน</span>
            </p>
            <p className="mt-auto border-t border-line pt-3 text-xs text-muted">
              {words.about}
              <span className="block tabular-nums">
                สัปดาห์ก่อน {formatAmount(row.lastWeek, row.currency)} · เฉลี่ย 4 สัปดาห์{' '}
                {formatAmount(row.fourWeekAverage, row.currency)}
              </span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** A bar drawn as a picture, so the page needs no style of its own. */
function Bar({ length }: { readonly length: number }): ReactNode {
  return (
    <svg aria-hidden="true" className="block h-2 w-full">
      <rect width="100%" height="8" rx="4" className="fill-raised" />
      {length === 0 ? null : (
        <rect width={`${String(length)}%`} height="8" rx="4" className="fill-ink" />
      )}
    </svg>
  );
}

const hasAny = (pair: WeekPair): boolean => pair.thisWeek !== 0 || pair.lastWeek !== 0;

/** Where the visitors came from this week, the busiest first, with the goals each brought. */
export function ChannelBars({
  channels,
}: {
  readonly channels: readonly ChannelMover[];
}): ReactNode {
  const ordered = [...channels].sort((a, b) => b.sessions.thisWeek - a.sessions.thisWeek);
  const longest = ordered[0]?.sessions.thisWeek ?? 0;
  return (
    <ul className="space-y-5">
      {ordered.map((row) => (
        <li key={`${row.channel}\u001f${row.currency}`} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h4 className="font-medium break-words text-ink">{channelName(row.channel)}</h4>
            <p className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tabular-nums">
                {formatAmount(row.sessions.thisWeek)}
              </span>
              <span className="text-sm text-muted">ครั้ง</span>
              <ChangeLine pct={row.sessions.changePct} good small />
            </p>
          </div>
          <Bar length={barLength(row.sessions.thisWeek, longest)} />
          <p className="text-xs text-muted tabular-nums">
            สัปดาห์ก่อน {formatAmount(row.sessions.lastWeek)} ครั้ง
            {hasAny(row.keyEvents)
              ? ` · เป้าหมายบนเว็บ ${formatAmount(row.keyEvents.thisWeek)} ครั้ง`
              : ''}
            {hasAny(row.revenueMinor)
              ? ` · ยอดขาย ${formatAmount(row.revenueMinor.thisWeek, row.currency)}`
              : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Figure({
  label,
  pair,
  currency,
  good,
}: {
  readonly label: string;
  readonly pair: WeekPair;
  readonly currency?: string;
  readonly good: boolean | undefined;
}): ReactNode {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">
        {formatAmount(pair.thisWeek, currency)}
      </dd>
      <dd>
        <ChangeLine pct={pair.changePct} good={good} small />
      </dd>
    </div>
  );
}

/** The ads that moved most, each with what it cost and what it brought. */
export function CampaignCards({
  campaigns,
}: {
  readonly campaigns: readonly CampaignMover[];
}): ReactNode {
  return (
    <ul className="grid gap-3 app:grid-cols-2">
      {campaigns.map((row) => (
        <li
          key={`${row.adAccount}\u001f${row.campaignId}\u001f${row.currency}`}
          className="space-y-4 rounded-2xl border border-line bg-panel p-5"
        >
          <h4 className="font-medium break-words text-ink">{row.campaignName}</h4>
          <dl className="grid grid-cols-3 gap-3">
            <Figure
              label="ค่าโฆษณา"
              pair={row.spendMinor}
              currency={row.currency}
              good={undefined}
            />
            <Figure label="คนติดต่อ" pair={row.leads} good />
            <Figure label="การซื้อ" pair={row.purchases} good />
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** A quiet week, said as good news rather than as an empty box. */
export function AllClear(): ReactNode {
  return (
    <p className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-5 text-ink">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-raised text-ok">
        <Icon path={ICON.check} />
      </span>
      สัปดาห์นี้ไม่มีอะไรผิดปกติ
    </p>
  );
}

/** A section of the report: a heading with an optional line under it. */
export function ReportSection({
  title,
  hint,
  children,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-2xl font-semibold">{title}</h3>
        {hint === undefined ? null : <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
