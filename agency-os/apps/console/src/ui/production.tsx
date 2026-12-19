import Link from 'next/link';
import type { ReactNode } from 'react';
import type { IdeaBatch, ProductionJob } from '../server/api/content-production-client';
import { formatDateTime, formatTime } from './format';
import { styleName } from './content-labels';
import { AutoRefresh } from './forms/auto-refresh';

/** What Claude is doing with an order (ADR 0058), in the words of the people who wait for it. */

/** The queue is looked at every half hour; after this long something is switched off. */
const LATE_MS = 45 * 60 * 1000;

const WORKING: Readonly<Record<ProductionJob['kind'], string>> = {
  ideas: 'Claude กำลังคิดคอนเทนต์ใหม่',
  make: 'Claude กำลังทำชิ้นนี้',
  fix: 'Claude กำลังแก้ชิ้นนี้',
};

export const isOpen = (job: Pick<ProductionJob, 'status'> | null): boolean =>
  job?.status === 'queued' || job?.status === 'working';

const isLate = (job: ProductionJob, now: Date): boolean =>
  job.status === 'queued' && now.getTime() - Date.parse(job.requestedAt) > LATE_MS;

export function workTitle(job: ProductionJob): string {
  if (job.status === 'queued') return 'รอ Claude มารับงาน';
  if (job.status === 'blocked') return 'Claude ทำต่อไม่ได้';
  return WORKING[job.kind];
}

/** One order: where it is, what was done so far, and what is missing when it stopped. */
export function WorkStatus({
  job,
  now,
}: {
  readonly job: ProductionJob;
  /** The time of the request. */
  readonly now: Date;
}): ReactNode {
  return (
    <div className="space-y-3">
      {isOpen(job) ? <AutoRefresh everyMs={10_000} /> : null}
      {job.status === 'queued' ? (
        <p className={isLate(job, now) ? 'text-warn' : 'text-muted'}>
          {isLate(job, now)
            ? 'รอนานกว่าปกติ คอมพิวเตอร์หรือแอป Claude อาจปิดอยู่'
            : `สั่งเมื่อ ${formatDateTime(job.requestedAt)} Claude จะมารับภายในครึ่งชั่วโมง`}
        </p>
      ) : null}
      {job.status === 'blocked' ? (
        <p role="alert" className="rounded-xl bg-warn-soft px-4 py-3 whitespace-pre-line text-warn">
          {job.note}
        </p>
      ) : null}
      {job.style === undefined ? null : (
        <p>
          <span className="font-semibold">สไตล์: </span>
          {styleName(job.style)}
        </p>
      )}
      {job.plan === undefined ? null : (
        <p>
          <span className="font-semibold">ไอเดีย: </span>
          <span className="break-words">{job.plan.idea}</span>
        </p>
      )}
      {job.status === 'working' && job.steps.length === 0 ? (
        <p className="text-muted">
          รับงานแล้ว{job.takenAt === undefined ? '' : `เมื่อ ${formatTime(job.takenAt)}`}{' '}
          กำลังอ่านข้อมูลแบรนด์
        </p>
      ) : null}
      {job.steps.length === 0 ? null : (
        <ol aria-label="สิ่งที่ Claude ทำ" className="space-y-1.5" aria-live="polite">
          {job.steps.map((step, index) => (
            <li
              key={step.at}
              className={`flex gap-3 ${
                job.status === 'working' && index === job.steps.length - 1
                  ? 'font-semibold text-ink'
                  : 'text-muted'
              }`}
            >
              <time dateTime={step.at} className="shrink-0 tabular-nums">
                {formatTime(step.at)}
              </time>
              <span className="min-w-0 break-words">{step.note}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The queue of a brand in a few lines: what is made now, what is stuck, how many wait. */
export function QueueSummary({
  jobs,
  titleOf,
  base,
  now,
}: {
  readonly jobs: readonly ProductionJob[];
  readonly titleOf: (itemId: string) => string | undefined;
  /** The content page's address. */
  readonly base: string;
  /** The time of the request. */
  readonly now: Date;
}): ReactNode {
  if (jobs.length === 0) return null;
  const shown = jobs.filter((job) => job.status !== 'queued');
  const waiting = jobs.filter((job) => job.status === 'queued');
  return (
    <section
      aria-label="งานของ Claude"
      className="rounded-2xl border border-line bg-panel px-5 py-4"
    >
      {jobs.some(isOpen) ? <AutoRefresh everyMs={15_000} /> : null}
      <ul className="space-y-1.5">
        {shown.map((job) => {
          const title = job.itemId === undefined ? undefined : titleOf(job.itemId);
          return (
            <li key={job.id} className="flex flex-wrap gap-x-3">
              <Link
                href={job.itemId === undefined ? `${base}/new` : `${base}/${job.itemId}`}
                className={`font-semibold underline ${job.status === 'blocked' ? 'text-warn' : ''}`}
              >
                {workTitle(job)}
                {title === undefined ? '' : `: ${title}`}
              </Link>
              {job.note === undefined ? null : <span className="text-muted">{job.note}</span>}
            </li>
          );
        })}
        {waiting.length === 0 ? null : (
          <li className={waiting.some((job) => isLate(job, now)) ? 'text-warn' : 'text-muted'}>
            รอ Claude มารับ {waiting.length} งาน
            {waiting.some((job) => isLate(job, now))
              ? ' นานกว่าปกติ คอมพิวเตอร์หรือแอป Claude อาจปิดอยู่'
              : ''}
          </li>
        )}
      </ul>
    </section>
  );
}

const LEARNED = [
  ['worked', 'ที่ได้ผลดี'],
  ['notWorked', 'ที่ไม่ค่อยได้ผล'],
  ['gaps', 'ข้อมูลที่ยังขาด'],
] as const;

/** What the research read from the brand's own results, so a person knows what ideas rest on. */
export function LearnedView({ learned }: { readonly learned: IdeaBatch['learned'] }): ReactNode {
  return (
    <section aria-label="ผลของโพสต์ที่ผ่านมา" className="grid gap-x-9 gap-y-5 sm:grid-cols-3">
      {LEARNED.filter(([key]) => learned[key].length > 0).map(([key, title]) => (
        <div key={key}>
          <h3 className="mb-1.5 font-semibold">{title}</h3>
          <ul className="space-y-1 text-muted">
            {learned[key].map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
