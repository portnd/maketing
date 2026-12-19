import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ContentItem } from '../server/api/client';
import { buttonClass, ICON, Icon } from './components';
import { filesText, megabytes, PieceCover } from './content-cards';
import { CopyButton } from './copy-button';

/** The caption as it is pasted into a post: the words, then the hashtags. */
export function captionText(item: Pick<ContentItem, 'body' | 'hashtags'>): string {
  return [item.body, item.hashtags.map((tag) => `#${tag}`).join(' ')]
    .filter((part) => part !== '')
    .join('\n\n');
}

export const archiveHref = (folder: string, itemId: string): string =>
  `${folder}/items/${itemId}/archive`;

/** Download the whole approved set, and copy its caption. */
export function TakeAway({
  item,
  hasFiles,
  folder,
}: {
  readonly item: Pick<ContentItem, 'id' | 'body' | 'hashtags'>;
  /** Told apart here: the API counts an item's files in lists only. */
  readonly hasFiles: boolean;
  readonly folder: string;
}): ReactNode {
  const caption = captionText(item);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!hasFiles ? null : (
        // A file, not a page: a plain link, so the browser saves it and nothing prefetches it.
        <a href={archiveHref(folder, item.id)} download className={buttonClass('primary')}>
          ดาวน์โหลดทั้งชุด
        </a>
      )}
      {caption === '' ? null : <CopyButton text={caption} label="คัดลอกแคปชัน" />}
    </div>
  );
}

/** Approved work, newest first, ready to post or to run as an ad. */
export function ReadyFiles({
  items,
  itemHref,
  folder,
}: {
  readonly items: readonly ContentItem[];
  readonly itemHref: (id: string) => string;
  readonly folder: string;
}): ReactNode {
  return (
    <ul aria-label="ไฟล์พร้อมใช้" className="divide-y divide-line">
      {items.map((item) => (
        <li
          key={item.id}
          className="grid grid-cols-[92px_minmax(0,1fr)] gap-4 py-6 first:pt-0 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-6"
        >
          <Link
            href={itemHref(item.id)}
            aria-hidden="true"
            tabIndex={-1}
            className="block aspect-4/5 overflow-hidden rounded-lg bg-panel"
          >
            <PieceCover item={item} folder={folder} />
          </Link>
          <div className="space-y-2">
            <h3 className="text-lg leading-snug font-semibold">
              <Link
                href={itemHref(item.id)}
                className="inline-flex items-start gap-1 underline decoration-ink/30 underline-offset-4 hover:decoration-ink"
              >
                {item.title}
                <Icon path={ICON.next} className="mt-0.5 size-5" />
              </Link>
            </h3>
            <p className="text-sm text-muted">
              {filesText(item.media) ?? 'มีแต่ข้อความ'}
              {item.media === undefined ? '' : ` รวม ${megabytes(item.media.bytes)}`}
            </p>
            {item.body === '' ? null : (
              <p className="line-clamp-2 max-w-prose text-sm text-ink">{item.body}</p>
            )}
            <TakeAway item={item} hasFiles={filesText(item.media) !== undefined} folder={folder} />
          </div>
        </li>
      ))}
    </ul>
  );
}
