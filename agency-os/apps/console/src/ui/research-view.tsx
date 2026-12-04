import type { ReactNode } from 'react';
import type { ResearchProgramView } from '../server/api/research-client';
import { Badge } from './components';
import { formatNumber } from './format';
import { programStageLabel } from './launch-labels';
import { waitingText } from './launch-view';

/**
 * The research tab's status view (ADR 0046): the brand research program's stage, the gate that
 * waits, the dossier versions and the MCP prompt for the work. Buttons and forms are passed in,
 * so it renders without Next.js in tests.
 */

const STAGES = ['collecting', 'submitted', 'approved'] as const;

export function ProgramStatus({
  view,
  decide,
}: {
  readonly view: ResearchProgramView;
  /** The decision form while the dossier waits, or null when this user may not decide it. */
  readonly decide: ReactNode;
}): ReactNode {
  const { program, next } = view;
  const current = program === null ? -1 : STAGES.indexOf(program.stage);
  const waiting = waitingText(next.waitingOn);
  return (
    <div className="space-y-4" id="gate">
      {program === null ? (
        <p className="text-sm text-slate-600">
          ยังไม่เริ่มงานวิจัยแบรนด์ งานวิจัยชิ้นแรกหรือขอบเขตงานวิจัยที่บันทึกจะเริ่มให้อัตโนมัติ
        </p>
      ) : null}
      <ol className="flex flex-wrap gap-2" aria-label="ขั้นของงานวิจัยแบรนด์">
        {STAGES.map((stage, index) => (
          <li key={stage}>
            <Badge tone={index === current ? 'info' : index < current ? 'success' : 'neutral'}>
              {programStageLabel(stage)}
              {index === current ? ' · ขั้นปัจจุบัน' : ''}
            </Badge>
          </li>
        ))}
      </ol>
      {program === null ? null : (
        <p className="text-sm text-slate-700">
          ขอบเขตงานวิจัยฉบับที่ {formatNumber(program.scopeVersion)}
          {program.submittedDossierVersion === null
            ? ''
            : ` · Dossier ที่ส่งล่าสุด ฉบับที่ ${formatNumber(program.submittedDossierVersion)}`}
          {program.approvedDossierVersion === null
            ? ''
            : ` · Dossier ที่อนุมัติ ฉบับที่ ${formatNumber(program.approvedDossierVersion)}`}
        </p>
      )}
      {program?.stage === 'submitted' ? (
        <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-3">
          <p className="text-sm font-medium text-sky-900">รออนุมัติ: Research Dossier</p>
          {waiting === null ? null : <p className="text-sm text-sky-900">{waiting}</p>}
          {decide}
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          {next.prompt === null
            ? 'งานวิจัยอนุมัติแล้ว ทุก engine (คอนเทนต์ โฆษณา B2B และเว็บ) ใช้ Dossier ฉบับนี้ได้'
            : `งานวิจัยทำใน Claude ด้วยพรอมต์ ${next.prompt}`}
        </p>
      )}
    </div>
  );
}
