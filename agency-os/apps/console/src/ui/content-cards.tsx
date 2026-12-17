import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ContentItem } from '../server/api/client';
import { STAGE_LABEL, stageOf, type Stage } from '../server/content/stages';
import { contentFormatLabel } from './content-labels';

/** Pieces of work as pictures first (ADR 0055): the same card for the team and for the client. */

export type Piece = Pick<
  ContentItem,
  'id' | 'title' | 'body' | 'format' | 'status' | 'media' | 'plannedAt' | 'mediaNotes'
>;

const STAGE_TONE: Readonly<Record<Stage, string>> = {
  making: 'bg-slate-100 text-slate-700',
  team: 'bg-amber-100 text-amber-900',
  client: 'bg-accent-soft text-accent',
  fix: 'bg-red-100 text-red-800',
  ready: 'bg-green-100 text-green-800',
};

export function StageTag({
  status,
  forClient = false,
}: {
  readonly status: ContentItem['status'];
  /** The client reads the tag: it is their own answer that is awaited. */
  readonly forClient?: boolean;
}): ReactNode {
  const stage = stageOf(status);
  return stage === undefined ? (
    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
      เก็บเข้าคลัง
    </span>
  ) : (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${STAGE_TONE[stage]}`}
    >
      {forClient && stage === 'client' ? 'รออนุมัติ' : STAGE_LABEL[stage]}
    </span>
  );
}

/** `คลิป 1 ภาพฟีด 5 สตอรี่ 5`, or undefined when there are no files yet. */
export function filesText(media: ContentItem['media']): string | undefined {
  if (media === undefined) return undefined;
  const parts = [
    media.clips > 0 ? `คลิป ${String(media.clips)}` : '',
    media.feed > 0 ? `ภาพฟีด ${String(media.feed)}` : '',
    media.stories > 0 ? `สตอรี่ ${String(media.stories)}` : '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? undefined : parts.join(' ');
}

/** `12 MB`; anything under one megabyte counts as one. */
export function megabytes(bytes: number): string {
  return `${String(Math.max(1, Math.round(bytes / 1_048_576)))} MB`;
}

/** The first picture, else the clip's own first frame, else the words that will become one. */
export function PieceCover({
  item,
  folder,
}: {
  readonly item: Piece;
  readonly folder: string;
}): ReactNode {
  const { media } = item;
  const fill = 'h-full w-full object-cover';
  if (media?.coverId !== undefined) {
    return <img src={`${folder}/${media.coverId}`} alt="" loading="lazy" className={fill} />;
  }
  if (media?.clipId !== undefined) {
    return (
      <video
        src={`${folder}/${media.clipId}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        aria-hidden="true"
        className={fill}
      />
    );
  }
  const words = item.body === '' ? item.mediaNotes : item.body;
  return (
    <span className="flex h-full flex-col justify-end p-4 text-sm leading-relaxed text-slate-600">
      <span className="line-clamp-6 whitespace-pre-line">{words ?? 'ยังไม่มีไฟล์'}</span>
    </span>
  );
}

export function PieceCard({
  item,
  href,
  folder,
  withStage = true,
}: {
  readonly item: Piece;
  readonly href: string;
  readonly folder: string;
  readonly withStage?: boolean;
}): ReactNode {
  const empty = filesText(item.media) === undefined;
  return (
    <Link href={href} className="group block">
      <span
        className={`block aspect-4/5 overflow-hidden rounded-xl bg-slate-100 ${
          empty ? 'border border-dashed border-slate-400 bg-white' : ''
        }`}
      >
        <PieceCover item={item} folder={folder} />
      </span>
      <span className="mt-2.5 block leading-snug font-semibold text-slate-900 group-hover:underline">
        {item.title}
      </span>
      <span className="mt-0.5 block text-sm text-slate-600">
        {filesText(item.media) ?? contentFormatLabel(item.format)}
      </span>
      {withStage ? (
        <span className="mt-1.5 block">
          <StageTag status={item.status} />
        </span>
      ) : null}
    </Link>
  );
}

export function PieceGrid({
  items,
  itemHref,
  folder,
  label,
  withStage = true,
}: {
  readonly items: readonly Piece[];
  readonly itemHref: (id: string) => string;
  readonly folder: string;
  readonly label: string;
  readonly withStage?: boolean;
}): ReactNode {
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 xl:grid-cols-4"
    >
      {items.map((item) => (
        <li key={item.id}>
          <PieceCard item={item} href={itemHref(item.id)} folder={folder} withStage={withStage} />
        </li>
      ))}
    </ul>
  );
}

/** One line per piece, for the lists on the home page. */
export function PieceRows({
  items,
  itemHref,
  folder,
  label,
}: {
  readonly items: readonly Piece[];
  readonly itemHref: (id: string) => string;
  readonly folder: string;
  readonly label: string;
}): ReactNode {
  return (
    <ul aria-label={label} className="divide-y divide-slate-200">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={itemHref(item.id)}
            className="group grid grid-cols-[56px_minmax(0,1fr)] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[56px_minmax(0,1fr)_auto]"
          >
            <span className="row-span-2 block h-[70px] overflow-hidden rounded-md bg-slate-100 text-[0px] sm:row-span-1">
              <PieceCover item={item} folder={folder} />
            </span>
            <span>
              <span className="block font-semibold text-slate-900 group-hover:underline">
                {item.title}
              </span>
              <span className="block text-sm text-slate-600">
                {filesText(item.media) ?? contentFormatLabel(item.format)}
              </span>
            </span>
            <span>
              <StageTag status={item.status} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
