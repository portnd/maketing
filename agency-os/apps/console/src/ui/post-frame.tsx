'use client';

import { useState, type ReactNode } from 'react';
import { isLong, type PostLook } from './post-look';

/**
 * A piece shown as its app shows it (the client's piece page): a feed card, or the tall screen of
 * a clip or a story. The app's own colours are drawn on purpose, so the frame stays the same in
 * any theme: it is a picture of the post, not part of our pages.
 */

/** Apps that put the words above the picture. */
const WORDS_FIRST = new Set(['facebook', 'linkedin']);

/** The brand's first letter in a circle, where the app shows the page's picture. */
function Avatar({ name, ring = false }: { readonly name: string; readonly ring?: boolean }) {
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? '•';
  return (
    <span
      aria-hidden="true"
      className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold text-app-ink ${
        ring
          ? 'bg-[#2a2622] shadow-[0_0_0_2px_var(--color-app),0_0_0_4px_var(--color-app-ring)]'
          : 'bg-[#3a3532] shadow-[0_0_0_1px_#ffffff30]'
      }`}
    >
      {letter}
    </span>
  );
}

const ICON: Readonly<Record<string, string>> = {
  heart:
    'M12 20.5s-7.5-4.6-9.3-9.3C1.4 7.8 3.6 4.5 7 4.5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 3.4 0 5.6 3.3 4.3 6.7-1.8 4.7-9.3 9.3-9.3 9.3z',
  comment: 'M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.6-4.3A8.5 8.5 0 1 1 20.5 11.5z',
  send: 'M21.5 3.5 10.5 13.5M21.5 3.5l-6.5 17-4.5-7-7-4.5z',
  save: 'M18.5 20.5 12 15l-6.5 5.5V4.5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1z',
  share: 'M13.5 5v4c-6 0-9.5 3.5-10 10 2.5-3.5 5.5-5 10-5v4l7-6.5z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

function Icon({
  name,
  className = 'size-6',
}: {
  readonly name: string;
  readonly className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`${className} fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]`}
    >
      <path d={ICON[name]} />
    </svg>
  );
}

/** The words of a post, cut to two lines as the app cuts them, opened on request. */
export function Caption({
  look,
  withName = false,
  className = '',
}: {
  readonly look: PostLook;
  /** Instagram starts the caption with the page's name. */
  readonly withName?: boolean;
  readonly className?: string;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const tags = look.hashtags.map((tag) => `#${tag}`).join(' ');
  const long = isLong(look.caption) || (tags !== '' && look.caption.split('\n').length > 1);
  if (look.caption === '' && tags === '') return null;
  return (
    <div className={`text-[15px] leading-snug ${className}`}>
      <p className={`whitespace-pre-line ${open || !long ? '' : 'line-clamp-2'}`}>
        {withName ? <b className="font-semibold">{look.brandName} </b> : null}
        {look.caption}
        {tags === '' ? null : (
          <span className="text-app-tag">
            {look.caption === '' ? '' : ' '}
            {tags}
          </span>
        )}
      </p>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
          className="pointer-events-auto mt-0.5 min-h-8 cursor-pointer text-app-ink/65 hover:text-app-ink"
        >
          {open ? 'ย่อลง' : 'เพิ่มเติม'}
        </button>
      ) : null}
    </div>
  );
}

const ACTIONS: Readonly<Record<string, readonly string[]>> = {
  facebook: ['ถูกใจ', 'แสดงความคิดเห็น', 'แชร์'],
  linkedin: ['ถูกใจ', 'แสดงความคิดเห็น', 'แชร์'],
};

/** A feed card: the page's name, the picture, the app's buttons and the words. */
export function FeedCard({
  look,
  children,
}: {
  readonly look: PostLook;
  /** The picture or clip; nothing for a post of words only. */
  readonly children?: ReactNode;
}): ReactNode {
  const wordsFirst = WORDS_FIRST.has(look.channel);
  const instagram = look.channel === 'instagram';
  const buttons = ACTIONS[look.channel];
  return (
    <article
      aria-label={`ตัวอย่างโพสต์บน ${look.brandName}`}
      className={`mx-auto w-full max-w-[440px] overflow-hidden rounded-[18px] text-app-ink shadow-[0_30px_90px_#000b] ${
        wordsFirst ? 'bg-app-card' : 'bg-app'
      }`}
    >
      <header className="flex items-center gap-2.5 px-3.5 py-2.5">
        <Avatar name={look.brandName} ring={instagram} />
        <span className="min-w-0 flex-1 leading-tight">
          <b className="block truncate text-sm font-semibold">{look.brandName}</b>
          {wordsFirst ? <span className="text-xs text-app-ink/60">เมื่อสักครู่ · สาธารณะ</span> : null}
        </span>
        <Icon name="more" className="size-6 stroke-[3]" />
      </header>
      {wordsFirst ? <Caption look={look} className="px-3.5 pb-3" /> : null}
      {children === undefined ? null : <div className="bg-app">{children}</div>}
      {instagram ? (
        <div aria-hidden="true" className="flex items-center gap-4 px-3.5 pt-3">
          <Icon name="heart" />
          <Icon name="comment" />
          <Icon name="send" />
          <span className="flex-1" />
          <Icon name="save" />
        </div>
      ) : null}
      {buttons === undefined ? null : (
        <div
          aria-hidden="true"
          className="mx-3.5 mt-1 flex justify-around border-t border-app-ink/15 py-2 text-sm text-app-ink/70"
        >
          {buttons.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      )}
      {wordsFirst ? null : (
        <Caption look={look} withName={instagram} className="px-3.5 pt-2 pb-4" />
      )}
    </article>
  );
}

/**
 * The tall screen of a clip or a story. A clip carries its words over the bottom and the app's
 * buttons on the right, where they cover the picture in the app too; a story has neither, only
 * its place in the run of stories along the top.
 */
export function TallFrame({
  look,
  story,
  children,
}: {
  readonly look: PostLook;
  /** Where this story stands in the run, when it is one. */
  readonly story?: { readonly at: number; readonly of: number };
  readonly children: ReactNode;
}): ReactNode {
  return (
    <article
      aria-label={`ตัวอย่าง${story === undefined ? 'คลิป' : 'สตอรี่'}บน ${look.brandName}`}
      className="relative mx-auto aspect-9/16 w-[min(100%,420px,calc((100dvh-250px)*0.5625))] min-w-[260px] overflow-hidden rounded-[18px] bg-app text-app-ink shadow-[0_30px_90px_#000b]"
    >
      {children}
      {story === undefined ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 bottom-24 z-20 flex flex-col items-center gap-5 drop-shadow-[0_1px_3px_#000a]"
          >
            <Icon name="heart" className="size-7" />
            <Icon name="comment" className="size-7" />
            <Icon name="share" className="size-7" />
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 max-h-[60%] overflow-y-auto bg-linear-to-t from-app/85 via-app/45 to-transparent px-3.5 pt-16 pb-7 pr-14 [scrollbar-width:none]">
            <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold drop-shadow-[0_1px_2px_#000]">
              <Avatar name={look.brandName} />
              {look.brandName}
            </p>
            <Caption look={look} className="drop-shadow-[0_1px_2px_#000]" />
          </div>
        </>
      ) : (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-linear-to-b from-app/55 to-transparent px-3 pt-2.5 pb-8">
          <div
            role="img"
            aria-label={`สตอรี่ที่ ${String(story.at)} จาก ${String(story.of)}`}
            className="flex gap-1"
          >
            {Array.from({ length: story.of }, (_, index) => (
              <span
                key={index}
                className={`h-0.5 flex-1 rounded-full ${index < story.at ? 'bg-app-ink' : 'bg-app-ink/35'}`}
              />
            ))}
          </div>
          <p className="mt-2.5 flex items-center gap-2 text-sm font-semibold drop-shadow-[0_1px_2px_#000]">
            <Avatar name={look.brandName} />
            {look.brandName}
          </p>
        </div>
      )}
    </article>
  );
}
