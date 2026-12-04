import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LaunchProjectView } from '../server/api/launch-client';
import type {
  Collector,
  CompetitorBoard,
  Dossier,
  DossierCheck,
  GeoBoard,
  GeoSummary,
  Keyword,
  KeywordUniverse,
  Opportunity,
  PerformanceBoard,
  PerformanceRun,
  ProgressItem,
  ResearchScope,
} from '../server/api/research-client';
import { Badge, EmptyState } from './components';
import { formatDate, formatDateTime, formatNumber } from './format';
import { audienceLabel } from './insight-labels';
import {
  assistantLabel,
  checkLabel,
  collectorLabel,
  collectorStateLabel,
  conversionLabel,
  coverageLabel,
  exclusionLabel,
  formatLabel,
  gateLabel,
  intentLabel,
  keywordSourceLabel,
  PLANNER_EXPORT_MARK,
  plannerExportNote,
  programStageLabel,
  rateVital,
  reopenReasonLabel,
  runStatusLabel,
  stageActionLabel,
  stageLabel,
  strategyLabel,
  VITAL_TEXT,
  type VitalRating,
} from './launch-labels';

/**
 * The launch and research tabs' views (ADR 0044, ADR 0047): the launch stage timeline with the
 * brand research it waits on, progress towards the dossier checks, the brief or scope and its
 * baseline, the research tables, the GEO and performance baselines and the dossier. Buttons and
 * forms are passed in, so these render without Next.js in tests. Text written from public pages
 * is shown as text, never as markup.
 */

const TABLE = 'min-w-full divide-y divide-slate-200 text-sm';
const TH = 'px-3 py-2 text-left font-medium text-slate-600';
const TD = 'px-3 py-2 text-slate-800';

/**
 * The stages of §8.15.2 a new launch goes through; those after strategy are locked until Web 1.
 * research_approved and personas_confirmed are legacy stages (ADR 0047), shown only when a launch
 * is still in one.
 */
const STAGES = [
  'intake',
  'research',
  'strategy',
  'design',
  'content',
  'build_qa',
  'launch',
  'hypercare',
  'live',
] as const;
const OPEN = 3;
const LEGACY = ['research_approved', 'personas_confirmed'] as const;

const percent = (value: number | null): string =>
  value === null ? '-' : `${(value * 100).toFixed(1)}%`;
const delta = (value: number | null): string =>
  value === null ? '-' : `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)} จุด`;

/** Who the work waits on, in Thai. */
export function waitingText(waitingOn: 'research_approval' | null): string | null {
  return waitingOn === 'research_approval'
    ? 'รอ agency_owner หรือ strategist อนุมัติงานวิจัยแบรนด์'
    : null;
}

/** Where the launch stands, the brand research it waits on or consumed, and the history. */
export function StageTimeline({
  view,
  researchHref,
}: {
  readonly view: LaunchProjectView;
  /** The brand's research tab. */
  readonly researchHref: string;
}): ReactNode {
  const { project, next, history, research } = view;
  const legacy = (LEGACY as readonly string[]).includes(project.stage);
  const current = legacy ? 1 : STAGES.indexOf(project.stage as (typeof STAGES)[number]);
  const waiting = waitingText(next.waitingOn);
  return (
    <div className="space-y-4" id="stages">
      <ol className="flex flex-wrap gap-2" aria-label="ขั้นของการเปิดตัวเว็บ">
        {STAGES.map((stage, index) => (
          <li key={stage}>
            <Badge
              tone={
                index === current
                  ? 'info'
                  : index < current
                    ? 'success'
                    : index >= OPEN
                      ? 'neutral'
                      : 'warning'
              }
            >
              {stageLabel(stage)}
              {index >= OPEN ? ' (ล็อกไว้ถึง Web 1)' : ''}
              {index === current ? ' · ขั้นปัจจุบัน' : ''}
            </Badge>
          </li>
        ))}
      </ol>
      {legacy ? (
        <p className="text-sm text-slate-600">
          โปรเจกต์นี้ค้างอยู่ที่ขั้นเดิม: {stageLabel(project.stage)} เริ่มวางกลยุทธ์ต่อได้เมื่องานวิจัยแบรนด์อนุมัติแล้ว
        </p>
      ) : null}
      <div
        className="space-y-1 rounded-md border border-slate-200 p-3 text-sm"
        aria-label="งานวิจัยแบรนด์"
      >
        <p>
          งานวิจัยแบรนด์:{' '}
          <Badge tone={research.approved ? 'success' : 'warning'}>
            {research.stage === null ? 'ยังไม่เริ่ม' : programStageLabel(research.stage)}
          </Badge>
          {research.approvedDossierVersion === null
            ? null
            : ` · Dossier ฉบับที่อนุมัติ ${formatNumber(research.approvedDossierVersion)}`}
        </p>
        {project.researchDossierVersion === null ? null : (
          <p>โปรเจกต์นี้ใช้ Dossier ฉบับที่ {formatNumber(project.researchDossierVersion)}</p>
        )}
        {waiting === null ? null : <p className="text-sky-900">{waiting}</p>}
        <Link href={researchHref} className="underline">
          เปิดแท็บวิจัยแบรนด์
        </Link>
      </div>
      <p className="text-sm text-slate-600">
        {next.prompt === null
          ? 'ขั้นนี้ไม่มีงานให้ Claude ทำต่อ'
          : `งานต่อไปทำใน Claude ด้วยพรอมต์ ${next.prompt}`}
      </p>
      <ol className="space-y-1 text-sm text-slate-700" aria-label="ประวัติ">
        {history.map((change) => (
          <li key={change.id}>
            {formatDateTime(change.occurredAt)} · {stageActionLabel(change.action)}
            {change.gate === null ? '' : ` (${gateLabel(change.gate)})`} → {stageLabel(change.to)}
            {change.reason === null ? '' : ` · เหตุผล: ${reopenReasonLabel(change.reason)}`}
            {change.note === null ? '' : ` · ${change.note}`}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ProgressList({
  progress,
}: {
  readonly progress: readonly ProgressItem[];
}): ReactNode {
  return (
    <ul className="space-y-1 text-sm" aria-label="ความคืบหน้า">
      {progress.map((item) => (
        <li key={item.check} className="flex items-center gap-2">
          <Badge tone={item.done ? 'success' : 'warning'}>{item.done ? 'ครบ' : 'ยังไม่ครบ'}</Badge>
          <span>
            {checkLabel(item.check)} · {formatNumber(item.have)}/{formatNumber(item.need)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function CollectorList({
  collectors,
}: {
  readonly collectors: readonly Collector[];
}): ReactNode {
  return (
    <ul className="space-y-1 text-sm" aria-label="แหล่งข้อมูลอัตโนมัติ">
      {collectors.map((collector) => (
        <li key={collector.name}>
          {collectorLabel(collector.name)}:{' '}
          <Badge tone={collector.state === 'ready' ? 'success' : 'neutral'}>
            {collectorStateLabel(collector.state)}
          </Badge>
          {collector.reason === undefined ? null : (
            <span className="ml-1 text-xs text-slate-500">{collector.reason}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * What a launch brief or a research scope shows (the same D14 fields), in the project view, the
 * program view and the dossier.
 */
export type BriefFields = Pick<
  ResearchScope,
  'version' | 'goals' | 'audiences' | 'currentSiteUrl' | 'constraints' | 'baseline'
>;

/** A brief or scope and its 28/90-day baseline. */
export function BriefSummary({
  brief,
  noun = 'โจทย์',
  empty = 'ยังไม่มีโจทย์ กรอกด้านล่าง หรือให้ Claude ร่างด้วยพรอมต์ launch_intake',
}: {
  readonly brief: BriefFields | null;
  readonly noun?: string;
  readonly empty?: string;
}): ReactNode {
  if (brief === null) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="space-y-3 text-sm">
      <p>
        {noun}ฉบับที่ {formatNumber(brief.version)} · เว็บเดิม {brief.currentSiteUrl ?? 'ยังไม่มี'}
      </p>
      <ul className="list-disc pl-5">
        {brief.goals.map((goal) => (
          <li key={goal}>{goal}</li>
        ))}
      </ul>
      <ul className="space-y-1">
        {brief.audiences.map((audience) => (
          <li key={audience.audience}>
            {audienceLabel(audience.audience)}: {audience.description} · conversion{' '}
            {conversionLabel(audience.primaryConversion)}
          </li>
        ))}
      </ul>
      {brief.constraints.length === 0 ? null : <p>ข้อจำกัด: {brief.constraints.join(' · ')}</p>}
      <BaselineTable baseline={brief.baseline} />
    </div>
  );
}

export function BaselineTable({
  baseline,
}: {
  readonly baseline: ResearchScope['baseline'];
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <p className="text-xs text-slate-500">
        Baseline ถึง {formatDate(baseline.through)} · Search Console ซิงก์ถึง{' '}
        {formatDate(baseline.searchConsoleSyncedThrough ?? undefined)}
      </p>
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>ช่วง</th>
            <th className={TH}>Sessions</th>
            <th className={TH}>Key events</th>
            <th className={TH}>อัตรา key event</th>
            <th className={TH}>คลิกจาก Google</th>
            <th className={TH}>CTR</th>
            <th className={TH}>คำค้นหน้าแรก</th>
            <th className={TH}>ลีด Meta</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {baseline.windows.map((window) => (
            <tr key={window.days}>
              <td className={TD}>{window.days} วัน</td>
              <td className={TD}>{formatNumber(window.kpis.sessions)}</td>
              <td className={TD}>{formatNumber(window.kpis.keyEvents)}</td>
              <td className={TD}>{percent(window.kpis.keyEventRate)}</td>
              <td className={TD}>{formatNumber(window.kpis.searchClicks)}</td>
              <td className={TD}>{percent(window.kpis.searchCtr)}</td>
              <td className={TD}>{formatNumber(window.kpis.queriesInTop10)}</td>
              <td className={TD}>{formatNumber(window.kpis.metaLeads)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A keyword's volume: the range and its source, or, when it comes from an approved Keyword
 * Planner export (ADR 0045), the range marked "Planner (export)" with the text exactly as Planner
 * showed it, the export's label and its export day.
 */
export function KeywordVolume({ keyword }: { readonly keyword: Keyword }): ReactNode {
  if (keyword.volume === null) return 'ไม่มีข้อมูล';
  const range = `${formatNumber(keyword.volume.min)}–${formatNumber(keyword.volume.max)}`;
  const mark = keyword.plannerExport;
  if (mark === null) return `${range} (${keywordSourceLabel(keyword.volume.source)})`;
  const note = plannerExportNote(mark, formatDate);
  return (
    <span className="space-y-1" title={note}>
      <span className="flex flex-wrap items-center gap-1">
        {range} <Badge tone="info">{PLANNER_EXPORT_MARK}</Badge>
      </span>
      <span className="block text-xs text-slate-500">
        แสดงใน Planner: {mark.shown} · {mark.label} · ส่งออกเมื่อ {formatDate(mark.exportedOn)}
      </span>
    </span>
  );
}

export function KeywordTable({ universe }: { readonly universe: KeywordUniverse }): ReactNode {
  if (universe.keywords.length === 0) {
    return <EmptyState>ยังไม่มีคีย์เวิร์ด Claude บันทึกด้วยเครื่องมือ record_keyword</EmptyState>;
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">
        {formatNumber(universe.stats.total)} คำ · {formatNumber(universe.stats.clusters)} กลุ่ม ·
        ติดหน้าแรก {formatNumber(universe.stats.rankingTop10)} คำ · มีปริมาณค้นหา{' '}
        {formatNumber(universe.stats.withVolume)} คำ (จาก {PLANNER_EXPORT_MARK}{' '}
        {formatNumber(universe.stats.withPlannerVolume)} คำ) · อันดับจาก Search Console{' '}
        {formatDate(universe.range.from)}–{formatDate(universe.range.to)}
      </p>
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>คำค้น</th>
              <th className={TH}>Intent</th>
              <th className={TH}>กลุ่ม</th>
              <th className={TH}>แหล่ง</th>
              <th className={TH}>ปริมาณค้นหา</th>
              <th className={TH}>อันดับตอนนี้</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {universe.keywords.map((keyword) => (
              <tr key={keyword.id}>
                <td className={TD}>
                  {keyword.query}
                  {keyword.mentionsHealth ? (
                    <span className="ml-1">
                      <Badge tone="warning">อ้างภาวะสุขภาพ (ใช้เป็นข้อมูลเท่านั้น)</Badge>
                    </span>
                  ) : null}
                </td>
                <td className={TD}>{intentLabel(keyword.intent)}</td>
                <td className={TD}>{keyword.cluster}</td>
                <td className={TD}>{keywordSourceLabel(keyword.source)}</td>
                <td className={TD}>
                  <KeywordVolume keyword={keyword} />
                </td>
                <td className={TD}>
                  {keyword.ranking === null
                    ? 'ยังไม่ติด'
                    : `${String(keyword.ranking.position)} · ${formatNumber(keyword.ranking.impressions)} impressions`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CompetitorBoardView({ board }: { readonly board: CompetitorBoard }): ReactNode {
  if (board.competitors.length === 0) {
    return (
      <EmptyState>ยังไม่มีคู่แข่ง Claude บันทึกด้วย record_competitor และ record_competitor_gap</EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2 text-sm">
        {board.competitors.map((competitor) => (
          <li key={competitor.id}>
            <a
              href={competitor.siteUrl}
              rel="noopener noreferrer nofollow"
              target="_blank"
              className="underline"
            >
              {competitor.name}
            </a>
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>หัวข้อ</th>
              <th className={TH}>คู่แข่งที่มี</th>
              <th className={TH}>แบรนด์ของเรา</th>
              <th className={TH}>ช่องว่าง</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {board.rows.map((row) => (
              <tr key={row.key}>
                <td className={TD}>
                  {row.topic}
                  {row.cluster === null ? null : (
                    <span className="block text-xs text-slate-500">กลุ่ม {row.cluster}</span>
                  )}
                </td>
                <td className={TD}>
                  {row.competitors.map((competitor) => competitor.name).join(', ')}
                </td>
                <td className={TD}>
                  {coverageLabel(row.coverage)}
                  {row.bestPosition === null ? '' : ` (อันดับ ${String(row.bestPosition)})`}
                </td>
                <td className={TD}>
                  <Badge tone={row.isGap ? 'warning' : 'success'}>
                    {row.isGap ? 'มีช่องว่าง' : 'ครอบคลุมแล้ว'}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OpportunityTable({
  opportunities,
  send,
}: {
  readonly opportunities: readonly Opportunity[];
  /** The "send to content" button, or null when this user may not send. */
  readonly send: (opportunity: Opportunity) => ReactNode;
}): ReactNode {
  if (opportunities.length === 0) {
    return <EmptyState>ยังไม่มีหัวข้อคอนเทนต์ Claude บันทึกด้วย record_opportunity</EmptyState>;
  }
  return (
    <div className="overflow-x-auto">
      <p className="mb-2 text-xs text-slate-500">
        คะแนน = ความต้องการ × ช่องว่าง × ความตรงกับเป้าหมาย × ความตรงกับกลุ่มลูกค้า (แต่ละตัว 0–3)
      </p>
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>หัวข้อ</th>
            <th className={TH}>กลุ่ม / intent</th>
            <th className={TH}>คะแนน</th>
            <th className={TH}>สถานะ</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {opportunities.map((row) => (
            <tr key={row.id}>
              <td className={TD}>
                {row.title}
                {row.format === null ? null : (
                  <span className="block text-xs text-slate-500">{formatLabel(row.format)}</span>
                )}
                {row.angle === null ? null : (
                  <span className="block text-xs text-slate-500">มุม: {row.angle}</span>
                )}
              </td>
              <td className={TD}>
                {audienceLabel(row.audience)} · {intentLabel(row.intent)}
              </td>
              <td className={TD}>
                <strong>{formatNumber(row.scoring.score)}</strong>
                <span className="block text-xs text-slate-500">
                  {row.scoring.demand} × {row.scoring.gap} × {row.scoring.intentFit} ×{' '}
                  {row.scoring.personaFit}
                </span>
              </td>
              <td className={TD}>
                {row.status === 'excluded' ? (
                  <>
                    <Badge tone="danger">ตัดออก: {exclusionLabel(row.exclusionReason ?? '')}</Badge>
                    {row.alternativeAngle === null ? null : (
                      <span className="block text-xs text-slate-500">
                        มุมทดแทน: {row.alternativeAngle}
                      </span>
                    )}
                  </>
                ) : row.contentItemId === null ? (
                  send(row)
                ) : (
                  <Badge tone="success">ส่งไปคอนเทนต์แล้ว</Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GeoSummaryTable({ summary }: { readonly summary: GeoSummary }): ReactNode {
  return (
    <div className="space-y-2 text-sm">
      <p>
        ตอบแล้ว {formatNumber(summary.answeredQuestions)}/{formatNumber(summary.questions)} คำถาม จาก{' '}
        {formatNumber(summary.assistantsCovered)} ผู้ช่วย · ถูกพูดถึง {percent(summary.mentionRate)} ·
        share of voice {percent(summary.shareOfVoice)}
      </p>
      {summary.byAssistant.length === 0 ? null : (
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>ผู้ช่วย AI</th>
              <th className={TH}>คำตอบ</th>
              <th className={TH}>ถูกพูดถึง</th>
              <th className={TH}>อันดับเฉลี่ย</th>
              <th className={TH}>อ้างเว็บแบรนด์</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {summary.byAssistant.map((row) => (
              <tr key={row.assistant}>
                <td className={TD}>{assistantLabel(row.assistant)}</td>
                <td className={TD}>{formatNumber(row.answered)}</td>
                <td className={TD}>{percent(row.mentionRate)}</td>
                <td className={TD}>
                  {row.averagePosition === null ? '-' : String(row.averagePosition)}
                </td>
                <td className={TD}>{formatNumber(row.citations)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {summary.competitorMentions.length === 0 ? null : (
        <p>
          คู่แข่งที่ถูกพูดถึง:{' '}
          {summary.competitorMentions
            .map((row) => `${row.name} (${formatNumber(row.mentions)})`)
            .join(', ')}
        </p>
      )}
    </div>
  );
}

export function GeoBoardView({
  geo,
  capture,
}: {
  readonly geo: {
    readonly summary: GeoSummary;
    readonly baseline: Pick<NonNullable<GeoBoard['baseline']>, 'capturedOn' | 'summary'> | null;
    readonly comparison: GeoBoard['comparison'];
  };
  /** The capture button, or null when this user may not capture. */
  readonly capture?: ReactNode;
}): ReactNode {
  return (
    <div className="space-y-3">
      {geo.summary.answers === 0 ? (
        <EmptyState>ยังไม่มีคำตอบจากผู้ช่วย AI Claude บันทึกด้วย record_geo_observation</EmptyState>
      ) : (
        <GeoSummaryTable summary={geo.summary} />
      )}
      {geo.baseline === null ? (
        <p className="text-sm text-slate-600">ยังไม่ได้บันทึก baseline</p>
      ) : (
        <p className="text-sm text-slate-600">
          Baseline วันที่ {formatDate(geo.baseline.capturedOn)} · ถูกพูดถึง{' '}
          {percent(geo.baseline.summary.mentionRate)} · share of voice{' '}
          {percent(geo.baseline.summary.shareOfVoice)}
        </p>
      )}
      {geo.comparison === null ? null : (
        <p className="text-sm text-slate-600">
          เทียบ baseline ({formatNumber(geo.comparison.daysSinceBaseline)} วัน): ถูกพูดถึง{' '}
          {delta(geo.comparison.mentionRateDelta)} · share of voice{' '}
          {delta(geo.comparison.shareOfVoiceDelta)}
          {geo.comparison.due.length === 0
            ? ''
            : ` · ถึงรอบเทียบ ${geo.comparison.due.map((day) => `${String(day)} วัน`).join(', ')}`}
        </p>
      )}
      {capture ?? null}
    </div>
  );
}

const RATING_TONE: Readonly<Record<VitalRating, 'success' | 'warning' | 'danger'>> = {
  good: 'success',
  needs_improvement: 'warning',
  poor: 'danger',
};

/** One Core Web Vital with its rating, or "-" without a value. */
export function Vital({
  label,
  vital,
  value,
}: {
  readonly label: string;
  readonly vital: 'lcpMs' | 'inpMs' | 'cls';
  readonly value: number | null;
}): ReactNode {
  if (value === null) return <span>{label} -</span>;
  const rating = rateVital(vital, value);
  const shown = vital === 'cls' ? value.toFixed(3) : `${formatNumber(Math.round(value))} ms`;
  return (
    <span className="mr-2">
      {label} {shown} <Badge tone={RATING_TONE[rating]}>{VITAL_TEXT[rating]}</Badge>
    </span>
  );
}

function RunRow({ run }: { readonly run: PerformanceRun }): ReactNode {
  const measurement = run.measurement;
  return (
    <tr>
      <td className={TD}>
        {formatDateTime(run.requestedAt)} · {strategyLabel(run.strategy)}
        <span className="block text-xs text-slate-500">{run.url}</span>
      </td>
      <td className={TD}>
        {runStatusLabel(run.status)}
        {run.failureCode === null ? '' : ` (${run.failureCode})`}
      </td>
      <td className={TD}>
        {measurement === null ? (
          '-'
        ) : (
          <>
            <span className="block">
              คะแนน Performance {measurement.scores.performance} · Accessibility{' '}
              {measurement.scores.accessibility ?? '-'} · SEO {measurement.scores.seo ?? '-'}
            </span>
            <span className="block">
              Lab: <Vital label="LCP" vital="lcpMs" value={measurement.lab.lcpMs} />
              <Vital label="CLS" vital="cls" value={measurement.lab.cls} />
            </span>
            {measurement.field === null ? (
              <span className="block text-xs text-slate-500">ยังไม่มีข้อมูลผู้ใช้จริง (CrUX)</span>
            ) : (
              <span className="block">
                ผู้ใช้จริง (p75): <Vital label="LCP" vital="lcpMs" value={measurement.field.lcpP75Ms} />
                <Vital label="INP" vital="inpMs" value={measurement.field.inpP75Ms} />
                <Vital label="CLS" vital="cls" value={measurement.field.clsP75} />
              </span>
            )}
          </>
        )}
      </td>
    </tr>
  );
}

export function PerformanceView({ board }: { readonly board: PerformanceBoard }): ReactNode {
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        เว็บเดิม: {board.currentSiteUrl ?? 'โจทย์ยังไม่ระบุ'}
        {board.waiver === null ? '' : ` · ยกเว้นการวัด: ${board.waiver}`}
      </p>
      {board.runs.length === 0 ? (
        <EmptyState>ยังไม่ได้วัดความเร็ว</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead>
              <tr>
                <th className={TH}>เมื่อ</th>
                <th className={TH}>สถานะ</th>
                <th className={TH}>ผล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {board.runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DossierChecks({ checks }: { readonly checks: readonly DossierCheck[] }): ReactNode {
  return (
    <ul className="space-y-1 text-sm" aria-label="ด่านคุณภาพ">
      {checks.map((check) => (
        <li key={check.id} className="flex flex-wrap items-center gap-2">
          <Badge tone={check.pass ? 'success' : 'danger'}>{check.pass ? 'ผ่าน' : 'ไม่ผ่าน'}</Badge>
          <span>{checkLabel(check.id)}</span>
          <span className="text-xs text-slate-500">{check.reason}</span>
        </li>
      ))}
    </ul>
  );
}

/** The whole Research Dossier as one printable document. */
export function DossierDocument({ dossier }: { readonly dossier: Dossier }): ReactNode {
  const active = dossier.opportunities.filter((row) => row.status === 'active');
  const excluded = dossier.opportunities.filter((row) => row.status === 'excluded');
  return (
    <article className="dossier space-y-6 text-sm">
      <header>
        <h1 className="text-2xl font-semibold">Research Dossier</h1>
        <p className="text-slate-600">
          สร้างเมื่อ {formatDateTime(dossier.generatedAt)} · งานวิจัย {programStageLabel(dossier.stage)}{' '}
          · {dossier.passed ? 'ผ่านด่านคุณภาพทุกข้อ' : 'ยังไม่ผ่านด่านคุณภาพ'}
        </p>
      </header>
      <section>
        <h2 className="text-lg font-semibold">ด่านคุณภาพ</h2>
        <DossierChecks checks={dossier.checks} />
      </section>
      <section>
        <h2 className="text-lg font-semibold">ขอบเขตงานวิจัยและ baseline</h2>
        {dossier.scope === null ? (
          <p>ยังไม่มีขอบเขตงานวิจัย</p>
        ) : (
          <BriefSummary brief={dossier.scope} noun="ขอบเขตงานวิจัย" />
        )}
      </section>
      <section>
        <h2 className="text-lg font-semibold">กลุ่มลูกค้า</h2>
        <ul className="space-y-1">
          {dossier.personas.map((persona) => (
            <li key={persona.id}>
              <strong>{persona.name}</strong> ({audienceLabel(persona.audience)}, {persona.status})
              — {persona.description}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-lg font-semibold">ข้อค้นพบ</h2>
        <p>
          หลักฐาน {formatNumber(dossier.evidence.total)} ชิ้น จาก{' '}
          {formatNumber(dossier.evidence.bySourceType.length)} ประเภทแหล่ง
        </p>
        <ul className="list-disc pl-5">
          {dossier.findings.map((finding) => (
            <li key={finding.id}>
              {finding.statement} ({finding.strength === 'supported' ? 'มีหลักฐานรองรับ' : 'อ่อน'})
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-lg font-semibold">
          คีย์เวิร์ด ({formatNumber(dossier.keywords.length)} คำ)
        </h2>
        <ul className="columns-2 list-disc pl-5">
          {dossier.keywords.map((keyword) => (
            <li key={keyword.id}>
              {keyword.query} · {intentLabel(keyword.intent)} · {keyword.cluster}
              {keyword.plannerExport
                ? ` · ${plannerExportNote(keyword.plannerExport, formatDate)}`
                : null}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-lg font-semibold">ช่องว่างจากคู่แข่ง</h2>
        <ul className="list-disc pl-5">
          {dossier.gaps.map((row) => (
            <li key={row.key}>
              {row.topic} — {row.competitors.map((competitor) => competitor.name).join(', ')} ·{' '}
              {coverageLabel(row.coverage)}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-lg font-semibold">หัวข้อคอนเทนต์ที่แนะนำ</h2>
        <ol className="list-decimal pl-5">
          {active.map((row) => (
            <li key={row.id}>
              {row.title} · คะแนน {formatNumber(row.scoring.score)}
            </li>
          ))}
        </ol>
        <h3 className="mt-3 font-semibold">หัวข้อที่ห้ามใช้</h3>
        {excluded.length === 0 ? (
          <p>ไม่มี</p>
        ) : (
          <ul className="list-disc pl-5">
            {excluded.map((row) => (
              <li key={row.id}>
                {row.title} · {exclusionLabel(row.exclusionReason ?? '')}
                {row.alternativeAngle === null ? '' : ` · มุมทดแทน: ${row.alternativeAngle}`}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="text-lg font-semibold">GEO baseline</h2>
        <GeoBoardView geo={dossier.geo} />
      </section>
      <section>
        <h2 className="text-lg font-semibold">ความเร็วเว็บเดิม</h2>
        {dossier.performance.run === null ? (
          <p>
            {dossier.performance.waiver === null
              ? 'ยังไม่ได้วัด'
              : `ยกเว้น: ${dossier.performance.waiver}`}
          </p>
        ) : (
          <p>
            {formatDate(dossier.performance.run.measuredOn)} ·{' '}
            {strategyLabel(dossier.performance.run.strategy)} · Performance{' '}
            {dossier.performance.run.scores.performance} ·{' '}
            <Vital label="LCP" vital="lcpMs" value={dossier.performance.run.lab.lcpMs} />
            <Vital label="CLS" vital="cls" value={dossier.performance.run.lab.cls} />
          </p>
        )}
      </section>
    </article>
  );
}
