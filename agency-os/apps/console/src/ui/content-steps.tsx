import Link from 'next/link';
import type { ReactNode } from 'react';
import { STAGE_LABEL, type Stage } from '../server/content/stages';
import { rowLink } from './components';

/** What the row marks: one step, the finished files, or all the work in hand. */
export type ContentStep = Stage | 'all';

const STEPS = ['all', 'making', 'team', 'client', 'fix', 'ready'] as const;

const label = (step: ContentStep) =>
  step === 'all' ? 'งานที่ทำอยู่' : step === 'ready' ? 'ไฟล์พร้อมใช้' : STAGE_LABEL[step];

/** The only row of links on the content pages (ADR 0057): each step of the work and its count. */
export function ContentSteps({
  base,
  counts,
  current,
}: {
  /** The content page's address. */
  readonly base: string;
  readonly counts: Readonly<Record<Stage, number>>;
  readonly current: ContentStep;
}): ReactNode {
  const inHand = counts.making + counts.team + counts.client + counts.fix;
  const href = (step: ContentStep) =>
    step === 'all' ? base : step === 'ready' ? `${base}/files` : `${base}?stage=${step}`;
  return (
    <nav aria-label="ขั้นของงาน" className="flex gap-[22px] overflow-x-auto [scrollbar-width:none]">
      {STEPS.map((step) => (
        <Link
          key={step}
          href={href(step)}
          aria-current={step === current ? 'page' : undefined}
          className={rowLink(step === current)}
        >
          {label(step)}
          <span className="font-normal tabular-nums">{step === 'all' ? inHand : counts[step]}</span>
        </Link>
      ))}
    </nav>
  );
}
