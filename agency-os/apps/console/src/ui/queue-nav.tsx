'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { GO_CLASS, ICON, Icon, ROUND_CLASS, ROUND_OFF_CLASS } from './components';
import type { Queue } from './queue';

/** Typing, a slider or a playing clip keeps its own arrow keys. */
function ownsArrows(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select, video') !== null)
  );
}

function Step({
  href,
  label,
  path,
}: {
  readonly href: string | undefined;
  readonly label: string;
  readonly path: string;
}): ReactNode {
  return href === undefined ? (
    <span aria-hidden="true" className={ROUND_OFF_CLASS}>
      <Icon path={path} />
    </span>
  ) : (
    <Link href={href} aria-label={label} className={ROUND_CLASS}>
      <Icon path={path} />
    </Link>
  );
}

/**
 * The way back to the list, and while the piece waits, which one of how many it is with the
 * pieces either side. The arrow keys move between them too.
 */
export function QueueNav({
  back,
  queue,
}: {
  readonly back: { readonly href: string; readonly label: string };
  readonly queue?: Queue;
}): ReactNode {
  const router = useRouter();
  const previous = queue?.previous;
  const next = queue?.next;
  useEffect(() => {
    const move = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.shiftKey || ownsArrows(event.target)) return;
      const to =
        event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : undefined;
      if (to === undefined) return;
      event.preventDefault();
      router.push(to);
    };
    window.addEventListener('keydown', move);
    return () => {
      window.removeEventListener('keydown', move);
    };
  }, [previous, next, router]);

  return (
    <nav aria-label="ไปยังชิ้นอื่น" className="flex items-center justify-between gap-3">
      <Link href={back.href} className={GO_CLASS}>
        <Icon path={ICON.back} />
        {back.label}
      </Link>
      {queue === undefined || queue.total < 2 ? null : (
        <div className="flex items-center gap-2.5">
          <Step href={previous} label="ชิ้นก่อนหน้า" path={ICON.previous} />
          <span className="font-medium text-ink tabular-nums">
            ชิ้นที่ {queue.position} จาก {queue.total}
          </span>
          <Step href={next} label="ชิ้นถัดไป" path={ICON.next} />
        </div>
      )}
    </nav>
  );
}
