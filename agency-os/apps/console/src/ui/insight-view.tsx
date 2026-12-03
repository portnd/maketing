import type { ReactNode } from 'react';
import type { Evidence, Finding, Persona, PersonaLeads } from '../server/api/insight-client';
import { Badge, EmptyState } from './components';
import { formatDate, formatDateTime, formatNumber } from './format';
import {
  audienceLabel,
  evidenceMethodLabel,
  evidenceSourceLabel,
  findingKindLabel,
  leadGoalLabel,
  PERSONA_TONE,
  personaStatusLabel,
} from './insight-labels';

/**
 * The audience tab's views (ADR 0035): evidence, findings with their strength, persona cards with
 * their status and freshness, and leads per persona. Buttons and forms are passed in, so these
 * render without Next.js in tests. Excerpts and statements are shown as text, never as markup.
 */

const TABLE = 'min-w-full divide-y divide-slate-200 text-sm';
const TH = 'px-3 py-2 text-left font-medium text-slate-600';
const TD = 'px-3 py-2 text-slate-800';

/** "อ่อน (สมมติฐาน)" or "มีหลักฐานรองรับ", with the counts behind it. */
export function StrengthBadge({ strength }: { readonly strength: Finding['strength'] }): ReactNode {
  const supported = strength.label === 'supported';
  return (
    <Badge tone={supported ? 'success' : 'warning'}>
      {supported ? 'มีหลักฐานรองรับ' : 'อ่อน (สมมติฐาน)'} · หลักฐาน {formatNumber(strength.evidence)} ชิ้น
      จาก {formatNumber(strength.sourceTypes)} แหล่ง
    </Badge>
  );
}

export function EvidenceList({ evidence }: { readonly evidence: readonly Evidence[] }): ReactNode {
  if (evidence.length === 0) {
    return (
      <EmptyState>
        ยังไม่มีหลักฐาน Claude บันทึกจากข้อมูลของแบรนด์และหน้าสาธารณะที่อ่านทีละหน้าด้วยพรอมต์ research_audiences
      </EmptyState>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>วันที่เห็น</th>
            <th className={TH}>แหล่ง</th>
            <th className={TH}>สิ่งที่พบ (คำของเรา)</th>
            <th className={TH}>ตัวเลข</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {evidence.map((row) => (
            <tr key={row.id}>
              <td className={TD}>{formatDate(row.observedOn)}</td>
              <td className={TD}>
                <p>{evidenceSourceLabel(row.sourceType)}</p>
                <p className="text-xs text-slate-500">{evidenceMethodLabel(row.method)}</p>
                {row.sourceUrl === undefined ? (
                  <p className="text-xs text-slate-500">{row.dataset}</p>
                ) : (
                  <a
                    href={row.sourceUrl}
                    rel="noopener noreferrer nofollow"
                    target="_blank"
                    className="text-xs break-all text-slate-600 underline"
                  >
                    {row.sourceUrl}
                  </a>
                )}
              </td>
              <td className={TD}>
                {row.excerpt}
                {row.redactedItems > 0 ? (
                  <span className="ml-1 text-xs text-slate-500">
                    (ลบข้อมูลส่วนบุคคล {formatNumber(row.redactedItems)} จุด)
                  </span>
                ) : null}
              </td>
              <td className={TD}>
                {row.metric === undefined
                  ? '-'
                  : `${row.metric.label}: ${formatNumber(row.metric.value)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FindingRow({ finding }: { readonly finding: Finding }): ReactNode {
  return (
    <li className="space-y-1 rounded-md border border-slate-200 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{findingKindLabel(finding.kind)}</Badge>
        {finding.audience === undefined ? null : (
          <span className="text-xs text-slate-500">{audienceLabel(finding.audience)}</span>
        )}
        <span className="font-medium">{finding.statement}</span>
      </p>
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <StrengthBadge strength={finding.strength} />
        {finding.strength.newestObservedOn === undefined
          ? null
          : `หลักฐานล่าสุด ${formatDate(finding.strength.newestObservedOn)}`}
      </p>
    </li>
  );
}

export function FindingList({ findings }: { readonly findings: readonly Finding[] }): ReactNode {
  if (findings.length === 0) {
    return <EmptyState>ยังไม่มีข้อค้นพบ</EmptyState>;
  }
  return (
    <ul className="space-y-2">
      {findings.map((finding) => (
        <FindingRow key={finding.id} finding={finding} />
      ))}
    </ul>
  );
}

function PersonaCard({
  persona,
  actions,
}: {
  readonly persona: Persona;
  readonly actions?: ReactNode;
}): ReactNode {
  return (
    <li id={`persona-${persona.id}`} className="space-y-2 rounded-md border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={PERSONA_TONE[persona.status]}>{personaStatusLabel(persona.status)}</Badge>
        <h3 className="text-base font-semibold">{persona.name}</h3>
        <span className="text-xs text-slate-500">{audienceLabel(persona.audience)}</span>
      </div>
      <p className="text-sm whitespace-pre-line text-slate-700">{persona.description}</p>
      <p className="text-sm">
        <span className="text-slate-500">เป้าหมาย:</span> {leadGoalLabel(persona.leadGoal)} ·{' '}
        <span className="text-slate-500">คำชวน:</span> {persona.cta}
      </p>
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <StrengthBadge strength={persona.strength} />
        {persona.freshUntil === undefined ? null : `ข้อมูลยังสดถึง ${formatDate(persona.freshUntil)}`}
        {persona.lastConfirmedAt === undefined
          ? null
          : ` · ยืนยันล่าสุด ${formatDateTime(persona.lastConfirmedAt)}`}
      </p>
      {persona.status === 'stale' ? (
        <p className="text-xs text-amber-800">
          หลักฐานเก่ากว่า 8 สัปดาห์ตั้งแต่ {formatDateTime(persona.staleSince)}{' '}
          คอนเทนต์ใหม่ใช้ไม่ได้จนกว่าจะเพิ่มหลักฐานใหม่และยืนยันอีกครั้ง
        </p>
      ) : null}
      <details>
        <summary className="cursor-pointer text-sm text-slate-600">
          ข้อค้นพบที่ใช้ ({formatNumber(persona.findings.length)})
        </summary>
        <ul className="mt-2 space-y-2">
          {persona.findings.map((finding) => (
            <FindingRow key={finding.id} finding={finding} />
          ))}
        </ul>
      </details>
      {actions}
    </li>
  );
}

/**
 * Persona cards grouped by what a person can do: waiting for confirmation first, then in use,
 * stale, drafts, and history (rejected and retired) folded away.
 */
export function PersonaCards({
  personas,
  decide,
  retire,
}: {
  readonly personas: readonly Persona[];
  readonly decide?: (persona: Persona) => ReactNode;
  readonly retire?: (persona: Persona) => ReactNode;
}): ReactNode {
  if (personas.length === 0) {
    return (
      <EmptyState>ยังไม่มีกลุ่มลูกค้า Claude เสนอจากข้อค้นพบที่มีหลักฐาน และทุกกลุ่มต้องมีคนยืนยันก่อนใช้</EmptyState>
    );
  }
  const of = (...statuses: readonly Persona['status'][]) =>
    personas.filter((persona) => statuses.includes(persona.status));
  const section = (
    title: string,
    list: readonly Persona[],
    actionsOf?: (persona: Persona) => ReactNode,
  ) =>
    list.length === 0 ? null : (
      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">{title}</h3>
        <ul className="space-y-3">
          {list.map((persona) => (
            <PersonaCard key={persona.id} persona={persona} actions={actionsOf?.(persona)} />
          ))}
        </ul>
      </section>
    );
  const history = of('rejected', 'retired');
  return (
    <div className="space-y-4">
      {section('รอยืนยัน', of('pending_confirmation'), decide)}
      {section('ใช้อยู่', of('confirmed'), retire)}
      {section('ข้อมูลเก่า (ต้องยืนยันใหม่)', of('stale'), retire)}
      {section('ร่าง', of('draft'), retire)}
      {history.length === 0 ? null : (
        <details>
          <summary className="cursor-pointer text-sm text-slate-600">
            ประวัติ: ไม่ยืนยันและเลิกใช้แล้ว ({formatNumber(history.length)})
          </summary>
          <ul className="mt-2 space-y-3">
            {history.map((persona) => (
              <PersonaCard key={persona.id} persona={persona} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function PersonaLeadsTable({ leads }: { readonly leads: PersonaLeads }): ReactNode {
  if (leads.personas.length === 0) {
    return <EmptyState>ยังไม่มีกลุ่มลูกค้า จึงยังไม่มีลีดแยกตามกลุ่ม</EmptyState>;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">
        คอนเทนต์ที่เผยแพร่ {formatDate(leads.from)} – {formatDate(leads.to)} นับผล{' '}
        {formatNumber(leads.attributionDays)} วันหลังเผยแพร่ จากรหัสแคมเปญในลิงก์ติดตาม
      </p>
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>กลุ่มลูกค้า</th>
              <th className={TH}>ชิ้นงาน</th>
              <th className={TH}>เซสชัน</th>
              <th className={TH}>Key events (GA4)</th>
              <th className={TH}>ลีด Meta</th>
              <th className={TH}>ลีดรวม</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.personas.map((row) => (
              <tr key={row.personaId}>
                <td className={TD}>
                  {row.name}{' '}
                  <span className="text-xs text-slate-500">{personaStatusLabel(row.status)}</span>
                </td>
                <td className={TD}>{formatNumber(row.items)}</td>
                <td className={TD}>{formatNumber(row.sessions)}</td>
                <td className={TD}>{formatNumber(row.keyEvents)}</td>
                <td className={TD}>{formatNumber(row.metaLeads)}</td>
                <td className={`${TD} font-semibold`}>{formatNumber(row.leads)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
