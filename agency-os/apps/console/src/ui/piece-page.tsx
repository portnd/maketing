import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ContentMediaFile } from '../server/api/content-media-client';
import { filesText, type Piece } from './content-cards';
import { contentFormatLabel } from './content-labels';
import type { ReelPiece } from './reel';
import type { Light } from './room';
import { RoomLight } from './room-light';
import { SetViewer } from './set-viewer';

/** What lights the room for a set: the clip, which opens first, else the first picture. */
export function setLight(files: readonly ContentMediaFile[], folder: string): Light | undefined {
  const file = files.find(({ kind }) => kind === 'video') ?? files[0];
  return file === undefined ? undefined : { src: `${folder}/${file.id}`, kind: file.kind };
}

/** The picture of a list's item with the tall frame of a clip, else its cover. */
const posterId = (item: Pick<Piece, 'media'>): string | undefined =>
  item.media?.storyId ?? item.media?.coverId;

/** What lights a page that lists work: the first piece that has a picture. */
export function listLight(
  items: readonly Pick<Piece, 'media'>[],
  folder: string,
): Light | undefined {
  const id = items.map(posterId).find((found) => found !== undefined);
  return id === undefined ? undefined : { src: `${folder}/${id}`, kind: 'image' };
}

/** A list's item as a poster in the reel (ADR 0057). */
export function reelPiece(
  item: Piece,
  folder: string,
  say: { readonly href: string; readonly line?: string; readonly action: string },
): ReelPiece {
  const image = posterId(item);
  const clip = item.media?.clipId;
  const files = filesText(item.media) ?? contentFormatLabel(item.format);
  const words = item.body === '' ? item.mediaNotes : item.body;
  return {
    id: item.id,
    title: item.title,
    href: say.href,
    line: say.line === undefined ? files : `${say.line} · ${files}`,
    action: say.action,
    ...(image !== undefined && { imageSrc: `${folder}/${image}` }),
    ...(clip !== undefined && { clipSrc: `${folder}/${clip}` }),
    ...(words !== undefined && { words }),
  };
}

/** One piece on its own (ADR 0057): the work large on one side, its name and the decision beside. */
export function PiecePage({
  title,
  files,
  folder,
  downloadable,
  back,
  tag,
  about,
  children,
}: {
  readonly title: string;
  readonly files: readonly ContentMediaFile[];
  readonly folder: string;
  readonly downloadable: boolean;
  readonly back: { readonly href: string; readonly label: string };
  readonly tag: ReactNode;
  readonly about: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="grid items-start gap-x-[clamp(20px,4vw,64px)] gap-y-5 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] app:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
      <RoomLight light={setLight(files, folder)} />
      {/* On a phone the one column is as wide as its widest strip unless it may shrink. */}
      <div className="min-w-0 app:sticky app:top-4">
        <SetViewer files={files} folder={folder} title={title} downloadable={downloadable} />
      </div>
      <div className="min-w-0 space-y-6 app:pt-[4dvh]">
        <div>
          <Link
            href={back.href}
            className="inline-flex min-h-11 items-center text-sm text-muted hover:text-ink"
          >
            ← {back.label}
          </Link>
          <h2 className="text-4xl font-semibold break-words">{title}</h2>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
            {tag}
            <span>{about}</span>
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
