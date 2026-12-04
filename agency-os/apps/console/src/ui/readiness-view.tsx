import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type { Readiness, ReadinessRequirement } from '../server/api/client';
import { Badge, Card } from './components';
import { formatDateTime } from './format';
import type { FormAction } from './forms/use-action-form';
import { RequirementStatusForm } from './forms/requirement-status-form';
import { businessModelLabel, levelLabel, ownerLabel, requirementStatusLabel } from './labels';

/**
 * The Data Readiness report (ADR 0031): a score, which engines can start, and a checklist of
 * every requirement grouped by engine. Automatic items are checked by the system; people record
 * the manual ones in place.
 */

const LEVEL_TONE = { blocker: 'danger', important: 'warning', nice_to_have: 'neutral' } as const;

const STATUS_TONE = {
  missing: 'danger',
  requested: 'warning',
  provided: 'info',
  verified: 'success',
  not_applicable: 'neutral',
} as const;

export function ReadinessSummary({ readiness }: { readonly readiness: Readiness }): ReactNode {
  const ready = readiness.engines.filter((engine) => engine.ready).length;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-6">
        <div>
          <p className="text-sm text-slate-600">คะแนนความพร้อม</p>
          <p className="text-4xl font-semibold text-slate-900" aria-label="คะแนนความพร้อม">
            {readiness.score}
            <span className="text-lg font-normal text-slate-500">/100</span>
          </p>
        </div>
        <p className="text-sm text-slate-600">
          พร้อมเริ่มงาน {ready} จาก {readiness.engines.length} ส่วน
        </p>
      </div>
      <p className="mt-3 text-sm text-slate-600">
        รูปแบบธุรกิจ: {businessModelLabel(readiness.businessModel)} · เรียงตามลำดับที่แนะนำให้เตรียมระบบ
      </p>
      <ol className="mt-3 flex flex-wrap gap-2" aria-label="ความพร้อมแต่ละส่วน">
        {readiness.engines.map((engine, index) => (
          <li
            key={engine.engine}
            className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm"
          >
            <span>
              {index + 1}. {engine.label}
            </span>
            {engine.ready ? (
              <Badge tone="success">พร้อม</Badge>
            ) : (
              <Badge tone="warning">ขาดสิ่งจำเป็น {engine.openBlockers.length} รายการ</Badge>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function RequirementRow({
  requirement,
  action,
}: {
  readonly requirement: ReadinessRequirement;
  readonly action: FormAction<FormState> | undefined;
}): ReactNode {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-900">{requirement.label}</span>
        <Badge tone={LEVEL_TONE[requirement.level]}>{levelLabel(requirement.level)}</Badge>
        <Badge tone={STATUS_TONE[requirement.status]}>
          {requirementStatusLabel(requirement.status)}
        </Badge>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {requirement.howToObtain} · ผู้รับผิดชอบ: {ownerLabel(requirement.owner)}
        {requirement.source === 'auto' ? ' · ระบบตรวจเอง' : ''}
        {requirement.updatedAt === undefined
          ? ''
          : ` · อัปเดต ${formatDateTime(requirement.updatedAt)}`}
      </p>
      {requirement.note === undefined ? null : (
        <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{requirement.note}</p>
      )}
      {requirement.evidenceUrl === undefined ? null : (
        <a
          href={requirement.evidenceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-block text-sm text-sky-700 underline"
        >
          ดูหลักฐาน
        </a>
      )}
      {requirement.source === 'manual' && action !== undefined ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-slate-600 hover:text-slate-900">
            อัปเดตสถานะ
          </summary>
          <RequirementStatusForm action={action} requirement={requirement} />
        </details>
      ) : null}
    </li>
  );
}

export function ReadinessChecklist({
  readiness,
  actionFor,
}: {
  readonly readiness: Readiness;
  /** The bound action that records one manual requirement; absent to show the list read-only. */
  readonly actionFor?: (key: string) => FormAction<FormState>;
}): ReactNode {
  return (
    <div className="space-y-6">
      {readiness.engines.map((engine) => {
        const requirements = readiness.requirements.filter((r) => r.engine === engine.engine);
        return (
          <Card key={engine.engine} title={engine.label}>
            <p className="-mt-2 mb-2 text-sm text-slate-600">
              {engine.ready ? 'พร้อมเริ่มงาน' : 'ยังเริ่มไม่ได้'} · คะแนน {engine.score}/100
            </p>
            <ul className="divide-y divide-slate-100">
              {requirements.map((requirement) => (
                <RequirementRow
                  key={requirement.key}
                  requirement={requirement}
                  action={actionFor?.(requirement.key)}
                />
              ))}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}
