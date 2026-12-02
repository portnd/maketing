import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Booking, MetricSummary } from '../server/api/client';
import { bangkokDate } from '../server/booking/time';
import type { PendingApprovals } from '../server/portal/loaders';
import { approvalPath } from '../server/portal/handlers';
import type { PipelineHeadline } from '../server/portal/view';
import { Badge, Card, EmptyState } from './components';
import { contentChannelLabel, contentFormatLabel } from './content-labels';
import {
  formatAmount,
  formatDate,
  formatDateTime,
  formatDay,
  formatMoney,
  formatTime,
} from './format';
import { bookingStatusLabel, metricLabel } from './labels';
import { channelLabel as pipelineChannelLabel } from './pipeline-labels';
import { Change } from './weekly-report';

/**
 * The Client Portal's building blocks (ADR 0039): plain, large and readable on a phone. Every
 * figure is the API's own; these only format it.
 */

/** "Agency staff, seeing the portal as your own role" and the way back to the console. */
export function PreviewBanner({
  role,
  consoleHref,
}: {
  readonly role: string;
  readonly consoleHref: string;
}): ReactNode {
  return (
    <div
      role="note"
      className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900"
    >
      คุณกำลังดูมุมมองลูกค้าในฐานะ{role} สิ่งที่เห็นและกดได้เป็นไปตามสิทธิ์ของคุณเอง ·{' '}
      <Link href={consoleHref} className="font-medium underline">
        กลับไปที่คอนโซล
      </Link>
    </div>
  );
}

/** One number with a caption, optionally a link to where it comes from. */
export function StatTile({
  label,
  value,
  href,
  hint,
}: {
  readonly label: string;
  readonly value: string;
  readonly href?: string;
  readonly hint?: string;
}): ReactNode {
  const body = (
    <>
      <span className="block text-sm text-slate-600">{label}</span>
      <span className="mt-1 block text-2xl font-semibold text-slate-900 tabular-nums">{value}</span>
      {hint === undefined ? null : (
        <span className="mt-1 block text-xs text-slate-500">{hint}</span>
      )}
    </>
  );
  const box = 'block rounded-lg border border-slate-200 bg-white p-4 shadow-sm';
  return href === undefined ? (
    <div className={box}>{body}</div>
  ) : (
    <Link href={href} className={`${box} hover:border-slate-400`}>
      {body}
    </Link>
  );
}

/** The week's metrics as tiles: this week, and the change from last week. */
export function KeyNumbers({ metrics }: { readonly metrics: readonly MetricSummary[] }): ReactNode {
  if (metrics.length === 0) {
    return <EmptyState>ยังไม่มีตัวเลขของสัปดาห์นี้ ทีมงานกำลังเชื่อมแหล่งข้อมูลให้</EmptyState>;
  }
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {metrics.map((row) => (
        <li
          key={`${row.metric}\u001f${row.currency ?? ''}`}
          className="rounded-lg border border-slate-200 bg-white p-4"
          aria-label={metricLabel(row.metric)}
        >
          <span className="block text-sm text-slate-600">{metricLabel(row.metric)}</span>
          <span className="mt-1 block text-xl font-semibold text-slate-900 tabular-nums">
            {formatAmount(row.thisWeek, row.currency)}
          </span>
          <span className="mt-1 block text-xs text-slate-500">
            เทียบสัปดาห์ก่อน <Change pct={row.changeVsLastWeekPct} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Open deal value and won this year, one line per currency. */
export function PipelineSummary({
  rows,
}: {
  readonly rows: readonly PipelineHeadline[];
}): ReactNode {
  if (rows.length === 0) return <EmptyState>ยังไม่มีดีลในไปป์ไลน์</EmptyState>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rows.map((row) => (
        <li key={row.currency} className="contents">
          <StatTile label="มูลค่าดีลที่กำลังคุย" value={formatMoney(row.openMinor, row.currency)} />
          <StatTile
            label="ปิดได้ปีนี้"
            value={formatMoney(row.wonToDateMinor, row.currency)}
            hint={`${String(row.wonCount)} ดีล`}
          />
        </li>
      ))}
    </ul>
  );
}

interface PendingRow {
  readonly key: string;
  readonly href: string;
  readonly kind: string;
  readonly title: string;
  readonly detail: string;
  readonly since: string;
}

function pendingRows(tenantId: string, brandId: string, pending: PendingApprovals): PendingRow[] {
  return [
    ...pending.content.map((item) => ({
      key: `content-${item.id}`,
      href: approvalPath(tenantId, brandId, 'content', item.id),
      kind: 'คอนเทนต์',
      title: item.title,
      detail: `${contentFormatLabel(item.format)} · ${contentChannelLabel(item.channel)}`,
      since: item.review?.submittedAt ?? item.createdAt,
    })),
    ...pending.outreach.map((draft) => ({
      key: `outreach-${draft.id}`,
      href: approvalPath(tenantId, brandId, 'outreach', draft.id),
      kind: 'ข้อความติดต่อ',
      title: draft.subject ?? 'ข้อความถึงผู้ติดต่อ (ไม่มีหัวเรื่อง)',
      detail: pipelineChannelLabel(draft.channel),
      since: draft.createdAt,
    })),
    ...pending.proposals.map((proposal) => ({
      key: `proposal-${proposal.id}`,
      href: approvalPath(tenantId, brandId, 'proposals', proposal.id),
      kind: 'ใบเสนอราคา',
      title: proposal.title,
      detail: `${formatMoney(proposal.totalMinor, proposal.currency)} · ใช้ได้ถึง ${formatDate(proposal.validUntil)}`,
      since: proposal.createdAt,
    })),
  ];
}

/** What waits for the client, each linking to where it is read and decided. */
export function PendingList({
  tenantId,
  brandId,
  pending,
  canDecide,
}: {
  readonly tenantId: string;
  readonly brandId: string;
  readonly pending: PendingApprovals;
  /** False for a read-only role: the list says so instead of inviting a decision. */
  readonly canDecide: boolean;
}): ReactNode {
  const rows = pendingRows(tenantId, brandId, pending);
  if (rows.length === 0) return <EmptyState>ไม่มีงานรออนุมัติ</EmptyState>;
  return (
    <div className="space-y-3">
      {canDecide ? null : (
        <p className="text-sm text-slate-600">บัญชีของคุณดูได้อย่างเดียว ผู้อนุมัติฝั่งลูกค้าเป็นผู้ตัดสินรายการเหล่านี้</p>
      )}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {rows.map((row) => (
          <li key={row.key}>
            <Link href={row.href} className="block space-y-1 p-4 hover:bg-slate-50">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="warning">{row.kind}</Badge>
                <span className="font-medium break-words text-slate-900">{row.title}</span>
              </span>
              <span className="block text-sm text-slate-600">{row.detail}</span>
              <span className="block text-xs text-slate-500">
                รอตั้งแต่ {formatDateTime(row.since)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const BOOKING_TONE = {
  requested: 'warning',
  confirmed: 'info',
  completed: 'success',
  cancelled: 'neutral',
  no_show: 'danger',
} as const;

export interface BookingNames {
  readonly service: (id: string) => string;
  readonly provider: (id: string) => string;
  readonly area: (id: string) => string;
}

/** Bookings by time, without personal data (the API shows a customer id only). */
export function BookingList({
  bookings,
  names,
  empty,
  actions,
}: {
  readonly bookings: readonly Booking[];
  readonly names: BookingNames;
  readonly empty: string;
  /** What the user may do with one booking; nothing for a read-only role. */
  readonly actions?: (booking: Booking) => ReactNode;
}): ReactNode {
  if (bookings.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-slate-100">
      {bookings.map((booking) => (
        <li key={booking.id} className="grid gap-3 py-3 md:grid-cols-[1fr_auto]">
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {formatDay(bangkokDate(new Date(booking.startsAt)))} ·{' '}
                {formatTime(booking.startsAt)}–{formatTime(booking.endsAt)}
              </span>
              <Badge tone={BOOKING_TONE[booking.status]}>
                {bookingStatusLabel(booking.status)}
              </Badge>
            </p>
            <p className="text-sm text-slate-700">
              {names.service(booking.serviceId)} · {names.provider(booking.providerId)} ·{' '}
              {names.area(booking.areaId)}
            </p>
            <p className="text-xs text-slate-500">
              {formatMoney(booking.priceMinor, booking.currency)}
            </p>
          </div>
          {actions === undefined ? null : actions(booking)}
        </li>
      ))}
    </ul>
  );
}

/** A section card with a link to its full page. */
export function SectionCard({
  title,
  href,
  linkLabel,
  children,
}: {
  readonly title: string;
  readonly href?: string;
  readonly linkLabel?: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Card title={title}>
      {children}
      {href === undefined || linkLabel === undefined ? null : (
        <p className="mt-4 text-sm">
          <Link href={href} className="font-medium text-slate-700 underline hover:text-slate-900">
            {linkLabel}
          </Link>
        </p>
      )}
    </Card>
  );
}
