import Link from 'next/link';
import type { ReactNode } from 'react';
import type {
  Account,
  Contact,
  Deal,
  Forecast,
  Outreach,
  Proposal,
} from '../server/api/pipeline-client';
import { Badge, Card, EmptyState } from './components';
import { formatDate, formatDateTime, formatMoney, formatMonth } from './format';
import {
  accountStatusLabel,
  channelLabel,
  lostReasonLabel,
  reviewStatusLabel,
  reviewTone,
  sizeBandLabel,
  sourceLabel,
  stageLabel,
} from './pipeline-labels';

/** The B2B pipeline's read-only views (ADR 0036). Amounts arrive in minor units. */

const BOARD_STAGES = ['lead', 'contacted', 'proposal_sent', 'negotiating', 'won', 'lost'] as const;

/** The parts that are present, joined with a middle dot; "-" when none is. */
export function joinPresent(parts: readonly (string | undefined)[], none = '-'): string {
  const present = parts.filter((part): part is string => part !== undefined && part !== '');
  return present.length === 0 ? none : present.join(' · ');
}

const bandLabel = (band: string | undefined): string | undefined =>
  band === undefined ? undefined : sizeBandLabel(band);

/** Σ value per currency, in integer minor units; currencies are never added together. */
export function totalsByCurrency(deals: readonly Pick<Deal, 'valueMinor' | 'currency'>[]): string {
  const totals = new Map<string, number>();
  for (const deal of deals)
    totals.set(deal.currency, (totals.get(deal.currency) ?? 0) + deal.valueMinor);
  if (totals.size === 0) return '-';
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, total]) => formatMoney(total, currency))
    .join(' + ');
}

export function DealBoard({
  deals,
  accountNames,
  dealHref,
}: {
  readonly deals: readonly Deal[];
  readonly accountNames: ReadonlyMap<string, string>;
  readonly dealHref: (dealId: string) => string;
}): ReactNode {
  if (deals.length === 0) {
    return <EmptyState>ยังไม่มีดีล เพิ่มองค์กรแล้วเปิดดีลจากหน้าขององค์กร</EmptyState>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6" aria-label="ดีลตามขั้น">
      {BOARD_STAGES.map((stage) => {
        const inStage = deals.filter((deal) => deal.stage === stage);
        return (
          <section key={stage} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {stageLabel(stage)} <span className="text-slate-500">({inStage.length})</span>
            </h3>
            <p className="mb-3 text-xs text-slate-600">{totalsByCurrency(inStage)}</p>
            <ul className="space-y-2">
              {inStage.map((deal) => (
                <li key={deal.id} className="rounded-md bg-white p-2 text-sm shadow-sm">
                  <Link
                    href={dealHref(deal.id)}
                    className="font-medium text-slate-900 hover:underline"
                  >
                    {deal.title}
                  </Link>
                  <p className="text-xs text-slate-600">
                    {accountNames.get(deal.accountId) ?? '-'}
                  </p>
                  <p className="text-xs text-slate-700">
                    {formatMoney(deal.valueMinor, deal.currency)}
                    {deal.expectedCloseDate === undefined
                      ? ''
                      : ` · ปิด ${formatDate(deal.expectedCloseDate)}`}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ForecastTable({ forecast }: { readonly forecast: Forecast }): ReactNode {
  if (forecast.currencies.length === 0) {
    return <EmptyState>ยังไม่มีดีลที่เปิดอยู่หรือปิดได้ในปีนี้</EmptyState>;
  }
  return (
    <div className="space-y-4">
      {forecast.currencies.map((currency) => (
        <div key={currency.currency} className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="mb-2 text-left text-xs text-slate-600">
              สกุลเงิน {currency.currency} · ปิดได้ปีนี้{' '}
              {formatMoney(currency.wonToDateMinor, currency.currency)} ({currency.wonCount} ดีล)
            </caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-4 font-medium">เดือนที่คาดว่าจะปิด</th>
                <th className="py-2 pr-4 font-medium">ดีล</th>
                <th className="py-2 pr-4 font-medium">มูลค่ารวม</th>
                <th className="py-2 font-medium">มูลค่าถ่วงน้ำหนัก</th>
              </tr>
            </thead>
            <tbody>
              {currency.months.map((month) => (
                <tr key={month.month} className="border-b border-slate-100">
                  <td className="py-2 pr-4">{formatMonth(month.month)}</td>
                  <td className="py-2 pr-4">{month.dealCount}</td>
                  <td className="py-2 pr-4">{formatMoney(month.openMinor, currency.currency)}</td>
                  <td className="py-2">{formatMoney(month.weightedMinor, currency.currency)}</td>
                </tr>
              ))}
              {currency.unscheduled.dealCount === 0 ? null : (
                <tr className="border-b border-slate-100">
                  <td className="py-2 pr-4">ยังไม่กำหนดวัน</td>
                  <td className="py-2 pr-4">{currency.unscheduled.dealCount}</td>
                  <td className="py-2 pr-4">
                    {formatMoney(currency.unscheduled.openMinor, currency.currency)}
                  </td>
                  <td className="py-2">
                    {formatMoney(currency.unscheduled.weightedMinor, currency.currency)}
                  </td>
                </tr>
              )}
              <tr className="font-semibold">
                <td className="py-2 pr-4">รวม</td>
                <td className="py-2 pr-4" />
                <td className="py-2 pr-4">
                  {formatMoney(currency.openTotalMinor, currency.currency)}
                </td>
                <td className="py-2">
                  {formatMoney(currency.weightedTotalMinor, currency.currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

export function ReviewQueue({
  outreach,
  proposals,
  outreachHref,
  proposalHref,
}: {
  readonly outreach: readonly Outreach[];
  readonly proposals: readonly Proposal[];
  readonly outreachHref: (id: string) => string;
  readonly proposalHref: (id: string) => string;
}): ReactNode {
  if (outreach.length === 0 && proposals.length === 0) {
    return <EmptyState>ไม่มีข้อความหรือข้อเสนอที่รออนุมัติ</EmptyState>;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {outreach.map((draft) => (
        <li key={draft.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
          <Badge tone="warning">{reviewStatusLabel(draft.status)}</Badge>
          <Link href={outreachHref(draft.id)} className="font-medium hover:underline">
            ข้อความ{channelLabel(draft.channel)}
            {draft.subject === undefined ? '' : `: ${draft.subject}`}
          </Link>
          <span className="text-xs text-slate-500">{formatDateTime(draft.updatedAt)}</span>
        </li>
      ))}
      {proposals.map((proposal) => (
        <li key={proposal.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
          <Badge tone="warning">{reviewStatusLabel(proposal.status)}</Badge>
          <Link href={proposalHref(proposal.id)} className="font-medium hover:underline">
            ข้อเสนอ: {proposal.title}
          </Link>
          <span className="text-xs text-slate-600">
            {formatMoney(proposal.totalMinor, proposal.currency)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function AccountTable({
  accounts,
  accountHref,
}: {
  readonly accounts: readonly Account[];
  readonly accountHref: (id: string) => string;
}): ReactNode {
  if (accounts.length === 0) return <EmptyState>ยังไม่มีองค์กร</EmptyState>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
            <th className="py-2 pr-4 font-medium">องค์กร</th>
            <th className="py-2 pr-4 font-medium">อุตสาหกรรม / ขนาด</th>
            <th className="py-2 pr-4 font-medium">ความเหมาะสม</th>
            <th className="py-2 pr-4 font-medium">สถานะ</th>
            <th className="py-2 font-medium">แหล่งที่มา</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((account) => (
            <tr key={account.id} className="border-b border-slate-100">
              <td className="py-2 pr-4">
                <Link href={accountHref(account.id)} className="font-medium hover:underline">
                  {account.name}
                </Link>
              </td>
              <td className="py-2 pr-4 text-slate-600">
                {joinPresent([account.industry, bandLabel(account.sizeBand)])}
              </td>
              <td className="py-2 pr-4">{account.fitScore ?? '-'}</td>
              <td className="py-2 pr-4">{accountStatusLabel(account.status)}</td>
              <td className="py-2 text-slate-600">{sourceLabel(account.source)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AccountDetails({ account }: { readonly account: Account }): ReactNode {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-xs text-slate-500">เว็บไซต์</dt>
        <dd>
          {account.website === undefined ? (
            '-'
          ) : (
            <a
              href={account.website}
              rel="noopener noreferrer"
              target="_blank"
              className="hover:underline"
            >
              {account.website}
            </a>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">อุตสาหกรรม · ขนาด · พื้นที่</dt>
        <dd>{joinPresent([account.industry, bandLabel(account.sizeBand), account.region])}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">ความเหมาะสม</dt>
        <dd>
          {account.fitScore === undefined ? '-' : `${String(account.fitScore)}/100`}
          {account.fitReason === undefined ? null : (
            <span className="block text-xs text-slate-600">{account.fitReason}</span>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">แหล่งที่มาของข้อมูล</dt>
        <dd>
          {sourceLabel(account.source)}
          {account.sourceNote === undefined ? null : (
            <span className="block text-xs text-slate-600">{account.sourceNote}</span>
          )}
        </dd>
      </div>
    </dl>
  );
}

export function ContactList({
  contacts,
  optOut,
}: {
  readonly contacts: readonly Contact[];
  /** The opt-out control for a contact still reachable; absent for read-only viewers. */
  readonly optOut?: (contact: Contact) => ReactNode;
}): ReactNode {
  if (contacts.length === 0) return <EmptyState>ยังไม่มีผู้ติดต่อ</EmptyState>;
  return (
    <ul className="divide-y divide-slate-100">
      {contacts.map((contact) => (
        <li key={contact.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
          <div className="text-sm">
            <p className="font-medium text-slate-900">
              {contact.fullName}
              {contact.role === undefined ? null : (
                <span className="font-normal text-slate-600"> · {contact.role}</span>
              )}
            </p>
            <p className="text-xs text-slate-600">
              {joinPresent([contact.email, contact.phone], 'ไม่มีอีเมลหรือเบอร์โทร')}
            </p>
            <p className="text-xs text-slate-500">
              แหล่งที่มา: {sourceLabel(contact.source)}
              {contact.sourceNote === undefined ? '' : ` (${contact.sourceNote})`}
            </p>
          </div>
          {contact.optedOut ? (
            <Badge tone="danger">ขอเลิกรับการติดต่อแล้ว {formatDateTime(contact.optedOutAt)}</Badge>
          ) : (
            optOut?.(contact)
          )}
        </li>
      ))}
    </ul>
  );
}

export function DealSummary({
  deal,
  accountName,
}: {
  readonly deal: Deal;
  readonly accountName: string;
}): ReactNode {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-xs text-slate-500">องค์กร</dt>
        <dd>{accountName}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">ขั้น</dt>
        <dd>
          {stageLabel(deal.stage)}
          {deal.lostReason === undefined ? null : (
            <span className="block text-xs text-slate-600">
              เหตุผล: {lostReasonLabel(deal.lostReason)}
              {deal.lostNote === undefined ? '' : ` — ${deal.lostNote}`}
            </span>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">มูลค่า</dt>
        <dd>{formatMoney(deal.valueMinor, deal.currency)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">คาดว่าจะปิด</dt>
        <dd>{formatDate(deal.expectedCloseDate)}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-xs text-slate-500">ข้อเสนอ</dt>
        <dd>
          {deal.offerName ?? '-'}
          {deal.offerText === undefined ? null : (
            <span className="block text-xs whitespace-pre-wrap text-slate-600">
              {deal.offerText}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}

function ReviewTrail({ item }: { readonly item: Outreach | Proposal }): ReactNode {
  return (
    <p className="text-xs text-slate-500">
      สร้าง {formatDateTime(item.createdAt)}
      {item.decidedAt === undefined ? '' : ` · ตัดสิน ${formatDateTime(item.decidedAt)}`}
      {item.decisionNote === undefined ? '' : ` (“${item.decisionNote}”)`}
      {item.sentAt === undefined ? '' : ` · ส่งแล้ว ${formatDateTime(item.sentAt)}`}
    </p>
  );
}

export function OutreachDetail({
  draft,
  contact,
}: {
  readonly draft: Outreach;
  readonly contact: Contact | undefined;
}): ReactNode {
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge tone={reviewTone(draft.status)}>{reviewStatusLabel(draft.status)}</Badge>
        <span className="text-sm text-slate-700">
          {channelLabel(draft.channel)} ถึง {contact?.fullName ?? '-'}
          {contact?.role === undefined ? '' : ` (${contact.role})`}
        </span>
        {contact?.optedOut === true ? <Badge tone="danger">ขอเลิกรับการติดต่อแล้ว</Badge> : null}
      </div>
      {draft.subject === undefined ? null : (
        <p className="mb-2 text-sm font-semibold text-slate-900">เรื่อง: {draft.subject}</p>
      )}
      <div className="mb-3 rounded-md bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-800">
        {draft.body}
      </div>
      <ReviewTrail item={draft} />
    </Card>
  );
}

export function ProposalDetail({ proposal }: { readonly proposal: Proposal }): ReactNode {
  const money = (minor: number) => formatMoney(minor, proposal.currency);
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge tone={reviewTone(proposal.status)}>{reviewStatusLabel(proposal.status)}</Badge>
        <span className="text-sm text-slate-700">ใช้ได้ถึง {formatDate(proposal.validUntil)}</span>
      </div>
      <div className="mb-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-4 font-medium">รายการ</th>
              <th className="py-2 pr-4 text-right font-medium">จำนวน</th>
              <th className="py-2 pr-4 text-right font-medium">ราคาต่อหน่วย</th>
              <th className="py-2 text-right font-medium">รวม</th>
            </tr>
          </thead>
          <tbody>
            {proposal.lines.map((line, index) => (
              <tr key={index} className="border-b border-slate-100">
                <td className="py-2 pr-4">{line.description}</td>
                <td className="py-2 pr-4 text-right">{line.quantity}</td>
                <td className="py-2 pr-4 text-right">{money(line.unitPriceMinor)}</td>
                <td className="py-2 text-right">{money(line.lineTotalMinor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-right">
            <tr>
              <td colSpan={3} className="py-1 pr-4 text-slate-600">
                รวมก่อนส่วนลด
              </td>
              <td className="py-1">{money(proposal.subtotalMinor)}</td>
            </tr>
            <tr>
              <td colSpan={3} className="py-1 pr-4 text-slate-600">
                ส่วนลด
              </td>
              <td className="py-1">-{money(proposal.discountMinor)}</td>
            </tr>
            <tr>
              <td colSpan={3} className="py-1 pr-4 text-slate-600">
                ภาษีมูลค่าเพิ่ม {(proposal.vatRateBp / 100).toFixed(2)}%
              </td>
              <td className="py-1">{money(proposal.vatMinor)}</td>
            </tr>
            <tr className="font-semibold">
              <td colSpan={3} className="py-1 pr-4">
                ยอดรวมทั้งสิ้น
              </td>
              <td className="py-1">{money(proposal.totalMinor)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <h3 className="mb-1 text-sm font-semibold text-slate-900">เนื้อหาข้อเสนอ (Markdown)</h3>
      <pre className="mb-3 max-h-[32rem] overflow-auto rounded-md bg-slate-50 p-3 text-sm whitespace-pre-wrap">
        {proposal.bodyMarkdown}
      </pre>
      <ReviewTrail item={proposal} />
    </Card>
  );
}
