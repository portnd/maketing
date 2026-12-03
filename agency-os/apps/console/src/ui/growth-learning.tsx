import Link from 'next/link';
import type { ReactNode } from 'react';
import type {
  BanditArm,
  ExampleBrief,
  NextTests,
  WinningExample,
  WinningExamples,
} from '../server/api/growth-client';
import { Badge, Button, EmptyState, Field, INPUT_CLASS } from './components';
import {
  contentChannelLabel,
  contentFormatLabel,
  contentGoalLabel,
  hookTypeLabel,
} from './content-labels';
import { formatDate, formatDateTime, formatNumber } from './format';
import { dimensionLabel } from './growth-labels';
import { dimensionValue, figure, percent } from './growth-view';

/**
 * Level 1 of the learning content creator (ADR 0043) on the growth page: this week's suggestion
 * of hook types and formats (a bandit, with its sample sizes) and the winning-example lookup.
 * Suggestions only: the plan stays with Claude and the team, the approval with a person.
 */

const TABLE = 'min-w-full divide-y divide-slate-200 text-sm';
const TH = 'px-3 py-2 text-left font-medium text-slate-600';
const TD = 'px-3 py-2 text-slate-800';

function ModeBadge({ mode }: { readonly mode: 'exploit' | 'explore' }): ReactNode {
  return mode === 'explore' ? (
    <Badge tone="info">ลองของใหม่</Badge>
  ) : (
    <Badge tone="success">ใช้สิ่งที่ได้ผล</Badge>
  );
}

function ArmTable({
  title,
  arms,
  label,
}: {
  readonly title: string;
  readonly arms: readonly BanditArm[];
  readonly label: (value: string) => string;
}): ReactNode {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{title}</h3>
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>ตัวเลือก</th>
              <th className={TH}>ชิ้นที่นับ</th>
              <th className={TH}>ได้ลีด</th>
              <th className={TH}>น้ำหนักข้อมูล</th>
              <th className={TH}>โอกาสได้ลีด</th>
              <th className={TH}>โอกาสดีที่สุด</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {arms.map((arm) => (
              <tr key={arm.value}>
                <td className={TD}>
                  {label(arm.value)}
                  <div className="mt-1 flex flex-wrap gap-1">
                    {arm.lowData ? <Badge tone="neutral">ข้อมูลน้อย</Badge> : null}
                    {arm.fatigued ? <Badge tone="warning">คนเริ่มเบื่อ</Badge> : null}
                  </div>
                </td>
                <td className={TD}>{formatNumber(arm.items)}</td>
                <td className={TD}>{formatNumber(arm.leadItems)}</td>
                <td className={TD}>{figure(arm.effectiveTrials)}</td>
                <td className={TD}>{percent(arm.posteriorMean)}</td>
                <td className={TD}>{percent(arm.probabilityBest)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** "แนวทางสัปดาห์นี้": the bandit's picks per slot and the evidence behind them. */
export function NextTestsView({ next }: { readonly next: NextTests }): ReactNode {
  const explore = next.slots.filter((slot) => slot.format.mode === 'explore').length;
  return (
    <div className="space-y-6">
      {next.status === 'not_enough_data' ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          ข้อมูลยังไม่พอ: มีชิ้นที่เผยแพร่และนับได้ {formatNumber(next.trials)} จาก{' '}
          {formatNumber(next.rule.minTrials)} ชิ้นที่ต้องการ แนวทางส่วนใหญ่จึงเป็นการลองของใหม่
          ยังไม่ใช่ผู้ชนะที่พิสูจน์แล้ว
        </p>
      ) : null}
      <p className="text-sm text-slate-600">
        ข้อเสนอสำหรับสัปดาห์ที่เริ่ม {formatDate(next.week)} จากชิ้นที่เผยแพร่แล้ว {formatNumber(next.trials)} ชิ้น
        (นับเมื่อเผยแพร่ครบ {formatNumber(next.rule.maturityDays)} วัน หรือได้ลีดแล้ว) ผลใหม่มีน้ำหนักมากกว่า
        (ครึ่งชีวิต {formatNumber(next.halfLifeWeeks)} สัปดาห์) เว้นอย่างน้อย{' '}
        {percent(next.rule.explorationShare)} ไว้ลองตัวเลือกที่ข้อมูลยังน้อย (สัปดาห์นี้ {formatNumber(explore)}{' '}
        ช่อง) เป็นข้อเสนอเท่านั้น แผนเป็นของทีมและคนอนุมัติก่อนเผยแพร่เสมอ · คำนวณเมื่อ{' '}
        {formatDateTime(next.generatedAt)}
      </p>
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>ช่อง</th>
              <th className={TH}>รูปแบบ</th>
              <th className={TH}>ประเภทฮุก</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {next.slots.map((slot) => (
              <tr key={slot.slot}>
                <td className={TD}>{formatNumber(slot.slot)}</td>
                <td className={TD}>
                  {contentFormatLabel(slot.format.value)} <ModeBadge mode={slot.format.mode} />
                </td>
                <td className={TD}>
                  {hookTypeLabel(slot.hookType.value)} <ModeBadge mode={slot.hookType.mode} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <ArmTable
          title={`รูปแบบ (${formatNumber(next.families.format.trials)} ชิ้น)`}
          arms={next.families.format.arms}
          label={contentFormatLabel}
        />
        <ArmTable
          title={`ประเภทฮุก (${formatNumber(next.families.hookType.trials)} ชิ้น)`}
          arms={next.families.hookType.arms}
          label={hookTypeLabel}
        />
      </div>
    </div>
  );
}

/** The lookup form: a plain GET, so the result is a link the team can share. */
export function ExampleLookupForm({
  brief,
  formats,
  goals,
}: {
  readonly brief: ExampleBrief | undefined;
  readonly formats: readonly string[];
  readonly goals: readonly string[];
}): ReactNode {
  return (
    <form method="get" className="grid items-end gap-3 sm:grid-cols-4">
      <div className="sm:col-span-2">
        <Field id="example-topic" label="หัวข้อที่จะเขียน" error={undefined}>
          <input
            id="example-topic"
            name="exampleTopic"
            type="text"
            maxLength={500}
            required
            defaultValue={brief?.topic}
            placeholder="เช่น นอนไม่หลับช่วงสอบ"
            className={INPUT_CLASS}
          />
        </Field>
      </div>
      <Field id="example-format" label="รูปแบบ (ไม่บังคับ)" error={undefined}>
        <select
          id="example-format"
          name="exampleFormat"
          defaultValue={brief?.format ?? ''}
          className={INPUT_CLASS}
        >
          <option value="">ทุกรูปแบบ</option>
          {formats.map((format) => (
            <option key={format} value={format}>
              {contentFormatLabel(format)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="example-goal" label="เป้าหมายลีด (ไม่บังคับ)" error={undefined}>
        <select
          id="example-goal"
          name="exampleGoal"
          defaultValue={brief?.goal ?? ''}
          className={INPUT_CLASS}
        >
          <option value="">ทุกเป้าหมาย</option>
          {goals.map((goal) => (
            <option key={goal} value={goal}>
              {contentGoalLabel(goal)}
            </option>
          ))}
        </select>
      </Field>
      <Button type="submit" variant="secondary">
        ค้นตัวอย่าง
      </Button>
    </form>
  );
}

/** What the result rests on, in words a person reads before trusting the ranking. */
export function examplesNote(found: WinningExamples): string {
  const { sample } = found;
  if (found.status === 'embeddings_not_configured') {
    return 'ยังไม่ได้ตั้งค่า embedding (Voyage) บนเซิร์ฟเวอร์ จึงค้นตัวอย่างไม่ได้ ระหว่างนี้ใช้ playbook และ scorecard แทน';
  }
  if (sample.embeddedItems === 0) {
    return `ข้อมูลยังไม่พอ: ชิ้นที่เผยแพร่แล้ว ${formatNumber(sample.publishedItems)} ชิ้นยังไม่ถูกเตรียมสำหรับค้น (ระบบทำทุกคืน)`;
  }
  if (found.status === 'not_enough_data') {
    return `ข้อมูลยังไม่พอ: มีชิ้นที่วัดผลได้ ${formatNumber(sample.attributedItems)} จาก ${formatNumber(sample.minAttributedItems)} ชิ้นที่ต้องการ ตัวอย่างด้านล่างเป็นชิ้นที่หัวข้อใกล้ที่สุด ยังไม่ใช่ผู้ชนะที่พิสูจน์แล้ว`;
  }
  return `จัดอันดับจาก ${formatNumber(sample.candidates)} ชิ้นที่หัวข้อใกล้ที่สุด ด้วยความใกล้ของหัวข้อและลีดที่ถ่วงน้ำหนักตามความสด (ครึ่งชีวิต ${formatNumber(found.halfLifeWeeks)} สัปดาห์) จากชิ้นที่วัดผลได้ ${formatNumber(sample.attributedItems)} ชิ้น ใช้เรียนรู้ ไม่ใช่ลอก`;
}

function ExampleCard({
  example,
  itemHref,
}: {
  readonly example: WinningExample;
  readonly itemHref: (id: string) => string;
}): ReactNode {
  const facts = [
    contentFormatLabel(example.format),
    contentChannelLabel(example.channel),
    example.hookType === undefined ? undefined : `ฮุก${hookTypeLabel(example.hookType)}`,
    example.goal === undefined ? undefined : contentGoalLabel(example.goal),
  ].filter((part): part is string => part !== undefined);
  return (
    <li className="space-y-1 rounded-md border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={itemHref(example.itemId)} className="font-medium text-sky-700 underline">
          {example.title}
        </Link>
        {example.comeback ? <Badge tone="warning">ลองกลับมาใช้ (เคยหยุดได้ผล)</Badge> : null}
      </div>
      {example.hook === undefined ? null : (
        <p className="text-slate-700">ฮุก: &ldquo;{example.hook}&rdquo;</p>
      )}
      <p className="text-xs text-slate-500">
        {facts.join(' · ')} · เผยแพร่ {formatDate(example.publishedOn)}
      </p>
      <p className="text-xs text-slate-500">
        ลีด {formatNumber(example.leads)} · เซสชัน {formatNumber(example.sessions)} · ลีดถ่วงความสด{' '}
        {figure(example.decayedLeads)} · หัวข้อใกล้ {percent(example.similarity)} · คะแนน{' '}
        {figure(example.score)}
      </p>
      {example.fatigued.length === 0 && example.fadedTrends.length === 0 ? null : (
        <p className="text-xs text-amber-700">
          {[
            ...example.fatigued.map(
              (flag) =>
                `${dimensionLabel(flag.dimension)}${dimensionValue(flag.dimension, flag.value)}เริ่มไม่ได้ผล`,
            ),
            ...example.fadedTrends.map((trend) => `เทรนด์ "${trend.topic}" หมดกระแสแล้ว`),
          ].join(' · ')}
        </p>
      )}
      <p className="whitespace-pre-line text-slate-600">
        {example.bodyExcerpt}
        {example.bodyTruncated ? '…' : ''}
      </p>
    </li>
  );
}

/** "ตัวอย่างที่ได้ผล": the examples with the sample they rest on. */
export function WinningExamplesView({
  found,
  itemHref,
}: {
  readonly found: WinningExamples;
  readonly itemHref: (id: string) => string;
}): ReactNode {
  return (
    <div className="space-y-3">
      <p
        className={
          found.status === 'ok'
            ? 'text-sm text-slate-600'
            : 'rounded-md bg-amber-50 p-3 text-sm text-amber-800'
        }
      >
        {examplesNote(found)}
        {found.sample.excludedAsStale > 0
          ? ` · ไม่แสดง ${formatNumber(found.sample.excludedAsStale)} ชิ้นที่ใช้สิ่งที่หยุดได้ผลแล้ว`
          : ''}
      </p>
      {found.examples.length === 0 ? (
        found.status === 'embeddings_not_configured' ? null : (
          <EmptyState>ยังไม่มีตัวอย่างสำหรับหัวข้อนี้</EmptyState>
        )
      ) : (
        <ol className="space-y-2">
          {found.examples.map((example) => (
            <ExampleCard key={example.itemId} example={example} itemHref={itemHref} />
          ))}
        </ol>
      )}
    </div>
  );
}
