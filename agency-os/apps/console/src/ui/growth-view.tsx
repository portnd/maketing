import Link from 'next/link';
import type { ReactNode } from 'react';
import type {
  AbTest,
  FatigueFlag,
  FlaggedItem,
  GrowthScorecard,
  Lesson,
  Quality,
  ScorecardItem,
  ScorecardWeek,
  TrendRef,
  TrendSignal,
  WorkingNow,
} from '../server/api/growth-client';
import { Badge, EmptyState } from './components';
import {
  contentChannelLabel,
  contentFormatLabel,
  contentGoalLabel,
  contentStatusLabel,
  hookTypeLabel,
} from './content-labels';
import { formatDate, formatDateTime, formatNumber } from './format';
import {
  abReasonLabel,
  abStatusLabel,
  dimensionLabel,
  LESSON_TONE,
  lessonAreaLabel,
  lessonMetricLabel,
  lessonStatusLabel,
  sourceTypeLabel,
  staleReasonLabel,
  STATE_TONE,
  trendStateLabel,
  trendStatusLabel,
} from './growth-labels';

/**
 * The Growth Content Loop's views (ADR 0040): the trend board, the lead scorecard (weekly trend,
 * what works now, what stopped working, A/B tests, quality) and the brand playbook. Buttons are
 * passed in, so these render without Next.js in tests.
 */

const TABLE = 'min-w-full divide-y divide-slate-200 text-sm';
const TH = 'px-3 py-2 text-left font-medium text-slate-600';
const TD = 'px-3 py-2 text-slate-800';

/** A share (0–1) as a whole percentage; absent as "-". */
export function percent(value: number | undefined): string {
  return value === undefined ? '-' : `${String(Math.round(value * 100))}%`;
}

/** A measured figure with up to two decimals; absent as "-". */
export function figure(value: number | undefined): string {
  if (value === undefined) return '-';
  return new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 }).format(value);
}

/** What a dimension's value means to a person (a format, a hook type, a channel or a topic). */
export function dimensionValue(dimension: string, value: string): string {
  if (dimension === 'format') return contentFormatLabel(value);
  if (dimension === 'hookType') return hookTypeLabel(value);
  if (dimension === 'channel') return contentChannelLabel(value);
  return value;
}

export function TrendBoard({
  signals,
  actions,
}: {
  readonly signals: readonly TrendSignal[];
  readonly actions?: (signal: TrendSignal) => ReactNode;
}): ReactNode {
  if (signals.length === 0) {
    return (
      <EmptyState>
        ยังไม่มีเทรนด์ ระบบเก็บคำค้นที่กำลังขึ้นจาก Search Console ทุกวัน และทีมบันทึกสิ่งที่เห็นจากหน้าสาธารณะผ่าน Claude
        ได้ด้วยพรอมต์ trend_research
      </EmptyState>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>เทรนด์</th>
            <th className={TH}>แหล่ง</th>
            <th className={TH}>สถานะ</th>
            <th className={TH}>โมเมนตัม</th>
            <th className={TH}>เห็นล่าสุด</th>
            <th className={TH}>ทีม</th>
            {actions === undefined ? null : <th className={TH}>ทำอะไรต่อ</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {signals.map((signal) => (
            <tr key={signal.id}>
              <td className={TD}>
                <p className="font-medium">{signal.topic}</p>
                <p className="text-xs text-slate-500">{signal.summary}</p>
                {signal.relatedOffer === undefined &&
                signal.relatedAudience === undefined ? null : (
                  <p className="text-xs text-slate-500">
                    เกี่ยวกับ:{' '}
                    {[signal.relatedOffer, signal.relatedAudience].filter(Boolean).join(' · ')}
                  </p>
                )}
                <p className="font-mono text-xs text-slate-400">{signal.id}</p>
              </td>
              <td className={TD}>
                {signal.sourceUrl === undefined ? (
                  sourceTypeLabel(signal.sourceType)
                ) : (
                  <a
                    href={signal.sourceUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                    className="text-sky-700 underline"
                  >
                    {sourceTypeLabel(signal.sourceType)}
                  </a>
                )}
              </td>
              <td className={TD}>
                <Badge tone={STATE_TONE[signal.state]}>{trendStateLabel(signal.state)}</Badge>
                <p className="text-xs text-slate-500">
                  ตั้งแต่ {formatDateTime(signal.stateChangedAt)}
                </p>
              </td>
              <td className={TD}>
                {signal.momentum}
                <span className="text-xs text-slate-500"> / สูงสุด {signal.peakMomentum}</span>
              </td>
              <td className={TD}>
                {formatDate(signal.lastObservedOn)}
                <p className="text-xs text-slate-500">
                  เห็น {formatNumber(signal.observationCount)} ครั้ง
                </p>
              </td>
              <td className={TD}>{trendStatusLabel(signal.status)}</td>
              {actions === undefined ? null : <td className={TD}>{actions(signal)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ScorecardWeeks({ weeks }: { readonly weeks: readonly ScorecardWeek[] }): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>สัปดาห์ (จันทร์)</th>
            <th className={TH}>เผยแพร่</th>
            <th className={TH}>เซสชัน</th>
            <th className={TH}>ลีด</th>
            <th className={TH}>ลีดต่อชิ้น</th>
            <th className={TH}>ผ่านตรวจรอบแรก</th>
            <th className={TH}>แก้ไขต่อชิ้น</th>
            <th className={TH}>คำต้องห้ามต่อการส่ง</th>
            <th className={TH}>ชั่วโมงถึงอนุมัติ (มัธยฐาน)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {weeks.map((week) => (
            <tr key={week.week}>
              <td className={TD}>{formatDate(week.week)}</td>
              <td className={TD}>{formatNumber(week.published)}</td>
              <td className={TD}>{formatNumber(week.sessions)}</td>
              <td className={TD}>{formatNumber(week.leads)}</td>
              <td className={TD}>{figure(week.leadsPerPublished)}</td>
              <td className={TD}>{percent(week.firstPassRate)}</td>
              <td className={TD}>{figure(week.revisionsPerItem)}</td>
              <td className={TD}>{figure(week.findingsPerSubmission)}</td>
              <td className={TD}>{figure(week.medianHoursToApprove)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TopItems({
  items,
  itemHref,
}: {
  readonly items: readonly ScorecardItem[];
  readonly itemHref: (id: string) => string;
}): ReactNode {
  if (items.length === 0) {
    return (
      <EmptyState>
        ยังไม่มีผลที่นับกลับมาได้ ใช้ลิงก์ติดตามของแต่ละชิ้นในโพสต์ แล้วผลจาก GA4 และ Meta จะเข้ามาภายในหนึ่งวันหลังซิงก์
      </EmptyState>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>ชิ้นงาน</th>
            <th className={TH}>เป้าหมาย</th>
            <th className={TH}>เผยแพร่</th>
            <th className={TH}>เซสชัน</th>
            <th className={TH}>ลีด (GA4 + Meta)</th>
            <th className={TH}>คะแนนตามความสด</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((item) => (
            <tr key={item.itemId}>
              <td className={TD}>
                <Link href={itemHref(item.itemId)} className="text-sky-700 underline">
                  {item.title}
                </Link>
                <p className="text-xs text-slate-500">
                  {contentFormatLabel(item.format)} · {contentChannelLabel(item.channel)}
                  {item.hookType === undefined ? '' : ` · ฮุก${hookTypeLabel(item.hookType)}`}
                  {item.variantGroup === undefined
                    ? ''
                    : ` · A/B ${item.variantGroup}/${item.variantLabel ?? '-'}`}
                </p>
              </td>
              <td className={TD}>{item.goal === undefined ? '-' : contentGoalLabel(item.goal)}</td>
              <td className={TD}>{formatDate(item.publishedOn)}</td>
              <td className={TD}>{formatNumber(item.sessions)}</td>
              <td className={TD}>
                {formatNumber(item.leads)}
                <span className="text-xs text-slate-500">
                  {' '}
                  ({formatNumber(item.keyEvents)} + {formatNumber(item.metaLeads)})
                </span>
              </td>
              <td className={TD}>{figure(item.score)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WorkingNowList({ ranked }: { readonly ranked: readonly WorkingNow[] }): ReactNode {
  if (ranked.length === 0) return <EmptyState>ยังไม่มีรูปแบบที่นำลีดมาได้ชัดเจน</EmptyState>;
  return (
    <ul className="space-y-1 text-sm">
      {ranked.map((entry) => (
        <li key={`${entry.dimension}:${entry.value}`}>
          <span className="text-slate-500">{dimensionLabel(entry.dimension)}: </span>
          <span className="font-medium">{dimensionValue(entry.dimension, entry.value)}</span>
          <span className="text-slate-600">
            {' '}
            · {figure(entry.score)} ลีดต่อชิ้น (ถ่วงความสด) จาก {formatNumber(entry.items)} ชิ้น · ล่าสุด{' '}
            {formatDate(entry.latestPublishedOn)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function StoppedWorking({
  fatigued,
  fadingTrends,
}: {
  readonly fatigued: readonly FatigueFlag[];
  readonly fadingTrends: readonly TrendRef[];
}): ReactNode {
  if (fatigued.length === 0 && fadingTrends.length === 0) {
    return <EmptyState>ยังไม่พบสิ่งที่หยุดได้ผล</EmptyState>;
  }
  return (
    <div className="space-y-3 text-sm">
      {fatigued.length === 0 ? null : (
        <ul className="space-y-1">
          {fatigued.map((flag) => (
            <li key={`${flag.dimension}:${flag.value}`}>
              <Badge tone="danger">ล้า</Badge>{' '}
              <span className="text-slate-500">{dimensionLabel(flag.dimension)}: </span>
              <span className="font-medium">{dimensionValue(flag.dimension, flag.value)}</span>
              <span className="text-slate-600">
                {' '}
                · ตั้งแต่ {formatDate(flag.since)} ได้ {figure(flag.recentLeadsPerItem)} ลีดต่อชิ้น (
                {formatNumber(flag.recentItems)} ชิ้น) เทียบกับเดิม {figure(flag.baselineLeadsPerItem)} (
                {formatNumber(flag.baselineItems)} ชิ้น)
              </span>
            </li>
          ))}
        </ul>
      )}
      {fadingTrends.length === 0 ? null : (
        <ul className="space-y-1">
          {fadingTrends.map((trend) => (
            <li key={trend.signalId}>
              <Badge tone={STATE_TONE[trend.state]}>{trendStateLabel(trend.state)}</Badge>{' '}
              <span className="font-medium">{trend.topic}</span>
              <span className="text-slate-600">
                {' '}
                · ตั้งแต่ {formatDateTime(trend.since)} · เห็นล่าสุด {formatDate(trend.lastObservedOn)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AbTests({ tests }: { readonly tests: readonly AbTest[] }): ReactNode {
  if (tests.length === 0) {
    return <EmptyState>ยังไม่มีการทดสอบ A/B ตั้งกลุ่มทดสอบและเวอร์ชันในบรีฟของคอนเทนต์</EmptyState>;
  }
  return (
    <ul className="space-y-3 text-sm">
      {tests.map((test) => (
        <li key={test.variantGroup} className="rounded-md border border-slate-200 p-3">
          <p>
            <span className="font-medium">{test.variantGroup}</span>{' '}
            <Badge tone={test.status === 'winner' ? 'success' : 'neutral'}>
              {abStatusLabel(test.status)}
            </Badge>
            {test.winner === undefined ? null : (
              <span className="text-green-800"> · เวอร์ชัน {test.winner} ชนะ</span>
            )}
          </p>
          <p className="text-xs text-slate-500">
            {abReasonLabel(test.reason)}
            {test.window === undefined
              ? ''
              : ` · เทียบช่วงเดียวกัน ${formatDate(test.window.from)} – ${formatDate(test.window.to)}`}
          </p>
          <ul className="mt-1 text-xs text-slate-700">
            {test.variants.map((variant) => (
              <li key={variant.label}>
                {variant.label}: {formatNumber(variant.sessions)} เซสชัน ·{' '}
                {formatNumber(variant.leads)} ลีด · {percent(variant.rate)}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function FadingTrendItems({
  items,
  itemHref,
}: {
  readonly items: readonly FlaggedItem[];
  readonly itemHref: (id: string) => string;
}): ReactNode {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm" aria-label="คอนเทนต์ที่ใช้เทรนด์ที่กำลังลงหรือหมดกระแส">
      {items.map((item) => (
        <li key={item.itemId}>
          <Link href={itemHref(item.itemId)} className="text-sky-700 underline">
            {item.title}
          </Link>{' '}
          <span className="text-slate-500">({contentStatusLabel(item.status)})</span>
          <span className="text-amber-800">
            {' '}
            · ใช้เทรนด์{' '}
            {item.trends
              .map((trend) => `${trend.topic} (${trendStateLabel(trend.state)})`)
              .join(', ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function QualitySummary({
  quality,
  halfLifeWeeks,
}: {
  readonly quality: Quality;
  readonly halfLifeWeeks: number;
}): ReactNode {
  const rows: readonly (readonly [string, string])[] = [
    [
      'ผ่านตรวจรอบแรก',
      `${percent(quality.firstPassRate)} (${formatNumber(quality.firstDecisions)} ชิ้น)`,
    ],
    ['รอบแก้ไขต่อชิ้นก่อนอนุมัติ', figure(quality.revisionsPerItem)],
    ['ชั่วโมงถึงอนุมัติ (มัธยฐาน)', figure(quality.medianHoursToApprove)],
    ['คำต้องห้ามต่อการส่งตรวจ', figure(quality.findingsPerSubmission)],
  ];
  return (
    <div className="text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-slate-500">
        ถ่วงน้ำหนักตามความสด: ผลที่เก่ากว่า {formatNumber(halfLifeWeeks)} สัปดาห์มีน้ำหนักครึ่งหนึ่ง
      </p>
    </div>
  );
}

/** The note every scorecard shows: where its numbers come from and how they are weighted. */
export function ScorecardNote({ card }: { readonly card: GrowthScorecard }): ReactNode {
  return (
    <p className="text-sm text-slate-600">
      ลีดในหน้านี้นับอัตโนมัติจาก GA4 (key events ของแคมเปญ UTM ของแต่ละชิ้น) และ Meta Ads
      (แคมเปญที่ตั้งชื่อตามรหัสชิ้นงาน) ภายใน {formatNumber(card.attributionDays)} วันหลังเผยแพร่
      แยกจากผลที่ทีมกรอกเองในหน้าคอนเทนต์ การจัดอันดับ &quot;ได้ผลตอนนี้&quot; ถ่วงน้ำหนักตามความสด (ครึ่งชีวิต{' '}
      {formatNumber(card.halfLifeWeeks)} สัปดาห์) ผลเก่าที่เท่ากันจึงไม่แซงผลใหม่ · คำนวณเมื่อ{' '}
      {formatDateTime(card.generatedAt)}
    </p>
  );
}

function LessonCard({
  lesson,
  actions,
}: {
  readonly lesson: Lesson;
  readonly actions?: ReactNode;
}): ReactNode {
  const scope = [
    lesson.scope.format === undefined ? undefined : contentFormatLabel(lesson.scope.format),
    lesson.scope.channel === undefined ? undefined : contentChannelLabel(lesson.scope.channel),
    lesson.scope.hookType === undefined ? undefined : `ฮุก${hookTypeLabel(lesson.scope.hookType)}`,
    lesson.scope.audience?.toUpperCase(),
    lesson.scope.goal === undefined ? undefined : contentGoalLabel(lesson.scope.goal),
  ].filter((part): part is string => part !== undefined);
  return (
    <li
      id={`lesson-${lesson.id}`}
      className="space-y-1 rounded-md border border-slate-200 p-3 text-sm"
    >
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone={LESSON_TONE[lesson.status]}>{lessonStatusLabel(lesson.status)}</Badge>
        {lesson.pendingAction === 'retire' ? <Badge tone="warning">รอตัดสินใจเลิกใช้</Badge> : null}
        <span className="font-medium">{lesson.statement}</span>
      </p>
      <p className="text-xs text-slate-500">
        {lessonAreaLabel(lesson.area)} · {lessonMetricLabel(lesson.metric)}
        {lesson.direction === 'higher' ? 'สูงกว่า' : 'ต่ำกว่า'} · ขอบเขต: {scope.join(', ')}
      </p>
      <p className="text-xs text-slate-500">
        หลักฐาน {formatDate(lesson.evidenceFrom)} – {formatDate(lesson.evidenceTo)}: ในขอบเขต{' '}
        {figure(lesson.evaluation.scopeValue)} ({formatNumber(lesson.evaluation.scopeItems)} ชิ้น)
        เทียบกับชิ้นอื่น {figure(lesson.evaluation.otherValue)} (
        {formatNumber(lesson.evaluation.otherItems)} ชิ้น)
        {lesson.evidence.reviewerComments > 0
          ? ` · ความเห็นผู้ตรวจ ${formatNumber(lesson.evidence.reviewerComments)} ครั้ง`
          : ''}
      </p>
      {lesson.lastConfirmedAt === undefined ? null : (
        <p className="text-xs text-slate-500">ยืนยันล่าสุด {formatDateTime(lesson.lastConfirmedAt)}</p>
      )}
      {lesson.staleReason === undefined ? null : (
        <p className="text-xs text-red-800">
          ล้าสมัยตั้งแต่ {formatDateTime(lesson.staleSince)}: {staleReasonLabel(lesson.staleReason)}
        </p>
      )}
      {actions}
    </li>
  );
}

/**
 * The playbook: what waits for a decision first (proposals and stale lessons put up for
 * retirement), then the lessons in use, then the history. Nothing disappears.
 */
export function Playbook({
  lessons,
  decide,
  retire,
}: {
  readonly lessons: readonly Lesson[];
  readonly decide?: (lesson: Lesson) => ReactNode;
  readonly retire?: (lesson: Lesson) => ReactNode;
}): ReactNode {
  if (lessons.length === 0) {
    return (
      <EmptyState>
        ยังไม่มีบทเรียน Claude เสนอบทเรียนจากผลจริงด้วยพรอมต์ review_growth
        และระบบตรวจว่าข้อมูลรองรับก่อนส่งให้คนอนุมัติ
      </EmptyState>
    );
  }
  const pending = lessons.filter((lesson) => lesson.pendingAction !== undefined);
  const active = lessons.filter(
    (lesson) => lesson.pendingAction === undefined && lesson.status === 'approved',
  );
  const stale = lessons.filter(
    (lesson) => lesson.pendingAction === undefined && lesson.status === 'stale',
  );
  const history = lessons.filter(
    (lesson) => lesson.status === 'rejected' || lesson.status === 'retired',
  );
  const section = (
    title: string,
    list: readonly Lesson[],
    actionsOf?: (lesson: Lesson) => ReactNode,
  ) =>
    list.length === 0 ? null : (
      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">{title}</h3>
        <ul className="space-y-2">
          {list.map((lesson) => (
            <LessonCard key={lesson.id} lesson={lesson} actions={actionsOf?.(lesson)} />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="space-y-4">
      {section('รอตัดสินใจ', pending, decide)}
      {section('ใช้อยู่ตอนนี้', active, retire)}
      {section('ล้าสมัย (ยังแสดงไว้ ไม่ควรใช้จนกว่าจะยืนยันใหม่)', stale, retire)}
      {history.length === 0 ? null : (
        <details>
          <summary className="cursor-pointer text-sm text-slate-600">
            ประวัติ: ไม่อนุมัติและเลิกใช้แล้ว ({formatNumber(history.length)})
          </summary>
          <ul className="mt-2 space-y-2">
            {history.map((lesson) => (
              <LessonCard key={lesson.id} lesson={lesson} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
