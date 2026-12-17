'use client';

import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { buttonClass } from './components';
import { useRoom } from './room-light';

export interface ReelPiece {
  readonly id: string;
  readonly title: string;
  readonly href: string;
  /** One line under the title: its step, or the first words of its caption. */
  readonly line: string;
  /** What the button under the title says. */
  readonly action: string;
  /** The picture on the poster, as tall as the set has it. */
  readonly imageSrc?: string;
  readonly clipSrc?: string;
  /** Shown on the poster while there is no file. */
  readonly words?: string;
}

/** How many posters stand left of the first piece, so the one in the middle has company. */
export const before = (count: number): number => (count > 3 ? 2 : count > 1 ? 1 : 0);

/** The last pieces moved to the front: the most urgent one opens in the middle. */
export function turned<T>(pieces: readonly T[]): T[] {
  const cut = pieces.length - before(pieces.length);
  return [...pieces.slice(cut), ...pieces.slice(0, cut)];
}

/** The position of the centre closest to `middle`. */
export function nearest(middle: number, centres: readonly number[]): number {
  let best = 0;
  centres.forEach((centre, at) => {
    if (Math.abs(centre - middle) < Math.abs((centres[best] ?? Infinity) - middle)) best = at;
  });
  return best;
}

const centreOf = (element: HTMLElement) => element.offsetLeft + element.offsetWidth / 2;

const CALM = '(prefers-reduced-motion: reduce)';

/** True only in a browser whose user did not ask for less motion. */
function useMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(CALM);
      query.addEventListener('change', changed);
      return () => {
        query.removeEventListener('change', changed);
      };
    },
    () => !window.matchMedia(CALM).matches,
    () => false,
  );
}

/**
 * The work as a row of posters (ADR 0057): the one in the middle plays its clip, lights the room
 * and says what to do; pressing another brings it to the middle. Scrolls, swipes and tabs.
 */
export function Reel({
  pieces,
  label,
}: {
  /** Most urgent first. */
  readonly pieces: readonly ReelPiece[];
  readonly label: string;
}): ReactNode {
  const list = useRef<HTMLUListElement>(null);
  const order = turned(pieces);
  const start = before(pieces.length);
  const [chosen, setChosen] = useState(start);
  const [playing, setPlaying] = useState(true);
  const motion = useMotion();
  const at = Math.min(chosen, order.length - 1);
  const now = order[at];
  // What is seen in the middle lights the room: the clip, or the picture that stands for it.
  useRoom(
    now?.clipSrc !== undefined && (motion || now.imageSrc === undefined)
      ? { src: now.clipSrc, kind: 'video' }
      : now?.imageSrc !== undefined
        ? { src: now.imageSrc, kind: 'image' }
        : undefined,
  );

  function centre(index: number, smooth: boolean): void {
    const row = list.current;
    const poster = row?.children[index];
    if (row === null || !(poster instanceof HTMLElement)) return;
    row.scrollTo({
      left: centreOf(poster) - row.clientWidth / 2,
      behavior: smooth && motion ? 'smooth' : 'instant',
    });
  }

  useLayoutEffect(() => {
    const row = list.current;
    const poster = row?.children[start];
    if (row !== null && poster instanceof HTMLElement) {
      row.scrollLeft = centreOf(poster) - row.clientWidth / 2;
    }
  }, [start]);

  useEffect(() => {
    const row = list.current;
    if (row === null) return undefined;
    const look = () => {
      const centres = [...row.children].map((poster) => centreOf(poster as HTMLElement));
      setChosen(nearest(row.scrollLeft + row.clientWidth / 2, centres));
    };
    row.addEventListener('scroll', look, { passive: true });
    return () => {
      row.removeEventListener('scroll', look);
    };
  }, []);

  if (now === undefined) return null;
  return (
    <section aria-label={label}>
      <ul
        ref={list}
        aria-label={label}
        className="reel relative left-1/2 flex w-screen -translate-x-1/2 snap-x snap-mandatory items-center gap-[clamp(14px,2.4vw,34px)] overflow-x-auto pt-4 pb-3 [scrollbar-width:none]"
      >
        {order.map((piece, index) => {
          const current = index === at;
          return (
            <li
              key={piece.id}
              className={`relative aspect-9/16 h-(--reel) shrink-0 snap-center transition duration-300 motion-reduce:transition-none ${
                current ? '' : 'scale-[.86] opacity-60 hover:opacity-85'
              }`}
            >
              <Link
                href={piece.href}
                aria-label={piece.title}
                aria-current={current ? 'true' : undefined}
                onClick={(event) => {
                  if (current || event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  centre(index, true);
                }}
                onKeyUp={(event) => {
                  if (event.key === 'Tab' && !current) centre(index, true);
                }}
                className="block h-full overflow-hidden rounded-[10px] bg-panel shadow-[0_6px_10px_#0005]"
              >
                {piece.imageSrc !== undefined ? (
                  <img src={piece.imageSrc} alt="" className="h-full w-full object-cover" />
                ) : piece.clipSrc !== undefined ? (
                  <video
                    src={`${piece.clipSrc}#t=0.5`}
                    preload="metadata"
                    muted
                    playsInline
                    aria-hidden="true"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full items-end p-5 leading-relaxed text-muted">
                    <span className="line-clamp-[9] whitespace-pre-line">
                      {piece.words ?? 'ยังไม่มีไฟล์'}
                    </span>
                  </span>
                )}
                {current && motion && playing && piece.clipSrc !== undefined ? (
                  <video
                    src={piece.clipSrc}
                    autoPlay
                    muted
                    loop
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 h-full w-full rounded-[10px] object-cover"
                  />
                ) : null}
              </Link>
              {current && motion && piece.clipSrc !== undefined ? (
                <button
                  type="button"
                  aria-label={playing ? 'หยุดคลิป' : 'เล่นคลิป'}
                  onClick={() => {
                    setPlaying(!playing);
                  }}
                  className="absolute right-2 bottom-2 grid size-11 cursor-pointer place-items-center rounded-full border border-line bg-film/70 text-ink hover:bg-black/80"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-current">
                    <path d={playing ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 5v14l11-7z'} />
                  </svg>
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="px-4 text-center" aria-live="polite">
        <h3 id={`reel-${now.id}`} className="text-4xl font-semibold">
          {now.title}
        </h3>
        <p className="mx-auto mb-4 line-clamp-1 max-w-prose text-muted">{now.line}</p>
        <Link
          href={now.href}
          aria-describedby={`reel-${now.id}`}
          className={`${buttonClass('primary')} min-h-[52px] px-8`}
        >
          {now.action}
        </Link>
      </div>
    </section>
  );
}
