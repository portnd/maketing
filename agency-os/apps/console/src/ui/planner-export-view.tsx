import type { ReactNode } from 'react';
import type { PlannerExport, PlannerExportDetail } from '../server/api/insight-client';
import { Badge, EmptyState } from './components';
import { formatDate, formatDateTime, formatNumber } from './format';
import { PLANNER_EXPORT_TONE, plannerExportStatusLabel } from './insight-labels';
import { actorLabel } from './labels';

/**
 * The audience tab's Keyword Planner card (ADR 0045): every export a person submitted from the
 * chat with its status, and for each one waiting for approval every row with the text exactly as
 * Planner showed it, so the approver sees what they sign. The decision form is passed in, so this
 * renders without Next.js in tests. Labels, queries and shown text are shown as text, never as
 * markup.
 */

const TABLE = 'min-w-full divide-y divide-slate-200 text-sm';
const TH = 'px-3 py-2 text-left font-medium text-slate-600';
const TD = 'px-3 py-2 text-slate-800';

/** One line on what approving does; shown above the exports. */
export const PLANNER_APPROVAL_NOTE =
  'การอนุมัติจะบันทึกไฟล์นี้เป็นหลักฐาน (Keyword Planner, ส่งออกเอง) ในชื่อผู้อนุมัติ และนับปริมาณการค้นหาเป็นดีมานด์ของคีย์เวิร์ด';

/** Every row of a pending export: the query, the shown text as stored, and the parsed range. */
export function PlannerRowsTable({ detail }: { readonly detail: PlannerExportDetail }): ReactNode {
  return (
    <div className="max-h-96 overflow-auto">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>คำค้น</th>
            <th className={TH}>ที่ Planner แสดง</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {detail.rows.map((row) => (
            <tr key={row.query}>
              <td className={TD}>{row.query}</td>
              <td className={TD}>
                <span className="whitespace-pre">{row.shown}</span>
                <span className="ml-2 text-xs text-slate-500">
                  ({formatNumber(row.min)}–{formatNumber(row.max)})
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlannerExportItem({
  item,
  detail,
  decide,
}: {
  readonly item: PlannerExport;
  readonly detail?: PlannerExportDetail | undefined;
  readonly decide?: ((item: PlannerExport) => ReactNode) | undefined;
}): ReactNode {
  const pending = item.status === 'pending_approval';
  return (
    <li
      id={`planner-export-${item.id}`}
      className="space-y-2 rounded-md border border-slate-200 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={PLANNER_EXPORT_TONE[item.status]}>
          {plannerExportStatusLabel(item.status)}
        </Badge>
        <h3 className="text-base font-semibold">{item.label}</h3>
      </div>
      <p className="text-sm text-slate-700">
        ส่งออกเมื่อ {formatDate(item.exportedOn)} · ค่าเฉลี่ยช่วง {formatDate(item.periodFrom)} –{' '}
        {formatDate(item.periodTo)} · พื้นที่ {item.locations} · ภาษา {item.language} ·{' '}
        {formatNumber(item.rowCount)} คำ
      </p>
      <p className="text-xs text-slate-500">
        เสนอโดย{actorLabel(item.requestedBy.type)} เมื่อ {formatDateTime(item.createdAt)}
        {item.decidedAt === undefined ? null : ` · ตัดสินเมื่อ ${formatDateTime(item.decidedAt)}`}
      </p>
      {pending ? (
        detail === undefined ? (
          <p className="text-sm text-amber-800">โหลดรายการคำค้นของไฟล์นี้ไม่ได้ กรุณารีเฟรชหน้าก่อนตัดสิน</p>
        ) : (
          <>
            <PlannerRowsTable detail={detail} />
            {decide?.(item)}
          </>
        )
      ) : null}
    </li>
  );
}

/**
 * The exports grouped by what a person can do: waiting for approval first (with their rows and
 * the decision form), then approved, then rejected folded away.
 */
export function PlannerExportList({
  exports,
  details,
  decide,
}: {
  readonly exports: readonly PlannerExport[];
  /** The rows of each pending export, by export id. */
  readonly details: ReadonlyMap<string, PlannerExportDetail>;
  readonly decide?: (item: PlannerExport) => ReactNode;
}): ReactNode {
  if (exports.length === 0) {
    return (
      <EmptyState>
        ยังไม่มีไฟล์จาก Keyword Planner ส่งออกปริมาณการค้นหาจากบัญชี Google Ads ของคุณเองแล้วให้ Claude
        ส่งมาให้อนุมัติที่นี่
      </EmptyState>
    );
  }
  const of = (status: PlannerExport['status']) => exports.filter((item) => item.status === status);
  const pending = of('pending_approval');
  const approved = of('approved');
  const rejected = of('rejected');
  const list = (items: readonly PlannerExport[], withRows: boolean) => (
    <ul className="space-y-3">
      {items.map((item) => (
        <PlannerExportItem
          key={item.id}
          item={item}
          detail={withRows ? details.get(item.id) : undefined}
          decide={withRows ? decide : undefined}
        />
      ))}
    </ul>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">{PLANNER_APPROVAL_NOTE}</p>
      {pending.length === 0 ? null : (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">รออนุมัติ</h3>
          {list(pending, true)}
        </section>
      )}
      {approved.length === 0 ? null : (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">อนุมัติแล้ว</h3>
          {list(approved, false)}
        </section>
      )}
      {rejected.length === 0 ? null : (
        <details>
          <summary className="cursor-pointer text-sm text-slate-600">
            ไม่อนุมัติ ({formatNumber(rejected.length)})
          </summary>
          <div className="mt-2">{list(rejected, false)}</div>
        </details>
      )}
    </div>
  );
}
