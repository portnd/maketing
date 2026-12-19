'use client';

import { useState, type ReactNode } from 'react';
import type { ContentMediaFile } from '../server/api/content-media-client';
import { GO_CLASS, ICON, Icon } from './components';
import { formatDateTime } from './format';
import { posted } from './post-look';
import { wordDiff } from './word-diff';

/** The round the client sent back, as the piece page needs it. */
export interface AskedRound {
  readonly comment?: string;
  readonly decidedAt: string;
  readonly shown?: {
    readonly body: string;
    readonly hashtags: readonly string[];
    readonly files: readonly ContentMediaFile[];
  };
}

/** How many files of this round are not in the last one, or moved: a short line for the client. */
export function filesChange(
  before: readonly { readonly id: string }[],
  now: readonly { readonly id: string }[],
): string {
  const old = new Set(before.map(({ id }) => id));
  const fresh = now.filter(({ id }) => !old.has(id)).length;
  if (fresh > 0) return `ไฟล์ใหม่ ${String(fresh)} จาก ${String(now.length)}`;
  if (before.length !== now.length) return 'ไฟล์น้อยลง';
  return before.every((file, at) => file.id === now[at]?.id) ? 'ไฟล์เหมือนเดิม' : 'สลับลำดับไฟล์';
}

type Side = 'before' | 'now';

/** What happened to the file at one place of the set, in the client's words. */
export function pairNote(
  before: readonly { readonly id: string }[],
  now: readonly { readonly id: string }[],
  at: number,
): { readonly changed: boolean; readonly note: string } {
  const was = before[at];
  const is = now[at];
  if (is === undefined) return { changed: true, note: 'รอบนี้เอาไฟล์นี้ออก' };
  if (was?.id === is.id) return { changed: false, note: 'ไฟล์นี้เหมือนรอบก่อน' };
  const from = before.findIndex(({ id }) => id === is.id);
  if (from >= 0) return { changed: true, note: `รอบนี้ย้ายไฟล์ที่ ${String(from + 1)} มาไว้ตรงนี้` };
  return { changed: true, note: was === undefined ? 'รอบนี้เพิ่มไฟล์นี้' : 'รอบนี้เปลี่ยนเป็นไฟล์ใหม่' };
}

function Media({
  file,
  folder,
  label,
}: {
  readonly file: ContentMediaFile;
  readonly folder: string;
  readonly label: string;
}): ReactNode {
  const size = 'mx-auto block h-auto max-h-[65dvh] w-auto max-w-full rounded-lg';
  return file.kind === 'video' ? (
    <video
      key={file.id}
      src={`${folder}/${file.id}`}
      width={file.width}
      height={file.height}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      className={size}
    />
  ) : (
    <img
      src={`${folder}/${file.id}`}
      width={file.width}
      height={file.height}
      alt={label}
      className={size}
    />
  );
}

/**
 * The two rounds' files, one place of the set at a time and large: flip between the rounds to see
 * the change, pick another place below. Opens on the first file that changed.
 */
function CompareFiles({
  before,
  now,
  folder,
}: {
  readonly before: readonly ContentMediaFile[];
  readonly now: readonly ContentMediaFile[];
  readonly folder: string;
}): ReactNode {
  const count = Math.max(before.length, now.length);
  const places = Array.from({ length: count }, (_, at) => pairNote(before, now, at));
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      places.findIndex(({ changed }) => changed),
    ),
  );
  const [side, setSide] = useState<Side>('before');
  if (count === 0) return <p className="text-sm text-muted">ไม่มีไฟล์ทั้งสองรอบ</p>;
  const file = (side === 'before' ? before : now)[at];
  const round = side === 'before' ? 'รอบก่อน' : 'รอบนี้';
  const place = places[at];
  const tab = (value: Side, label: string) => (
    <button
      type="button"
      aria-pressed={side === value}
      onClick={() => {
        setSide(value);
      }}
      className={`min-h-11 flex-1 cursor-pointer rounded-full px-4 font-medium ${
        side === value ? 'bg-ink text-paper' : 'text-muted hover:text-ink'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-3">
      <div role="group" aria-label="ดูรอบไหน" className="flex gap-1 rounded-full bg-film p-1">
        {tab('before', 'รอบก่อน')}
        {tab('now', 'รอบนี้')}
      </div>
      <figure className="space-y-2">
        {file === undefined ? (
          <p className="grid min-h-40 place-items-center rounded-lg bg-film text-muted">
            {round}ไม่มีไฟล์นี้
          </p>
        ) : file.kind === 'video' ? (
          <Media file={file} folder={folder} label={`${round} ไฟล์ที่ ${String(at + 1)}`} />
        ) : (
          <button
            type="button"
            aria-label={`${round} ไฟล์ที่ ${String(at + 1)} · แตะเพื่อสลับรอบ`}
            onClick={() => {
              setSide(side === 'before' ? 'now' : 'before');
            }}
            className="block w-full cursor-pointer"
          >
            <Media file={file} folder={folder} label={`${round} ไฟล์ที่ ${String(at + 1)}`} />
          </button>
        )}
        <figcaption className="text-center text-sm">
          <b className="font-semibold">{round}</b>
          {count > 1 ? ` · ไฟล์ที่ ${String(at + 1)} จาก ${String(count)}` : ''} ·{' '}
          <span className={place?.changed === true ? 'text-ok' : 'text-muted'}>{place?.note}</span>
        </figcaption>
      </figure>
      {count > 1 ? (
        <ul aria-label="เลือกไฟล์ที่จะเทียบ" className="flex flex-wrap justify-center gap-2">
          {places.map(({ changed }, place) => (
            <li key={place}>
              <button
                type="button"
                aria-current={place === at ? 'true' : undefined}
                aria-label={`ไฟล์ที่ ${String(place + 1)}${changed ? ' (เปลี่ยน)' : ''}`}
                onClick={() => {
                  setAt(place);
                }}
                className={`relative grid size-11 cursor-pointer place-items-center rounded-full border-2 font-medium ${
                  place === at ? 'border-ink bg-ink text-paper' : 'border-line text-ink'
                }`}
              >
                {place + 1}
                {changed ? (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-ok ring-2 ring-panel"
                  />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {count > 1 ? (
        <p className="text-center text-xs text-muted">จุดสีเขียว = ไฟล์ที่เปลี่ยน · แตะที่ภาพเพื่อสลับรอบ</p>
      ) : (
        <p className="text-center text-xs text-muted">แตะที่ภาพเพื่อสลับรอบ</p>
      )}
    </div>
  );
}

/** The caption with what was taken out struck through and what was put in marked. */
export function CaptionDiff({
  before,
  after,
}: {
  readonly before: string;
  readonly after: string;
}): ReactNode {
  const parts = wordDiff(before, after);
  if (parts.every(({ kind }) => kind === 'same')) {
    return <p className="text-sm text-muted">แคปชันเหมือนเดิม</p>;
  }
  return (
    <p className="leading-relaxed whitespace-pre-wrap">
      {parts.map((part, at) =>
        part.kind === 'same' ? (
          <span key={at}>{part.text}</span>
        ) : part.kind === 'removed' ? (
          <del key={at} className="rounded bg-bad-soft px-0.5 text-bad">
            <span className="sr-only">ลบ </span>
            {part.text}
          </del>
        ) : (
          <ins key={at} className="rounded bg-ok-soft px-0.5 text-ok no-underline">
            <span className="sr-only">เพิ่ม </span>
            {part.text}
          </ins>
        ),
      )}
    </p>
  );
}

/**
 * A piece back in front of the client after they asked for a fix: what they asked, when, and,
 * on request, the last round against this one: the caption's changes marked, the files large, one
 * place of the set at a time, flipped between the rounds.
 */
export function WhatChanged({
  asked,
  caption,
  files,
  folder,
}: {
  readonly asked: AskedRound;
  /** This round's caption, hashtags included. */
  readonly caption: string;
  readonly files: readonly ContentMediaFile[];
  readonly folder: string;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const shown = asked.shown;
  const before = shown === undefined ? undefined : posted(shown.body, shown.hashtags);
  return (
    <section aria-labelledby="what-changed" className="space-y-3 rounded-xl bg-panel p-4">
      <h3 id="what-changed" className="text-lg font-semibold">
        รอบนี้แก้ตามที่คุณขอ
      </h3>
      {asked.comment === undefined ? null : (
        <blockquote className="border-l-2 border-line pl-3 whitespace-pre-line">
          {asked.comment}
        </blockquote>
      )}
      <p className="text-sm text-muted">
        คุณขอแก้เมื่อ {formatDateTime(asked.decidedAt)}
        {shown === undefined || before === undefined
          ? ''
          : ` · ${before === caption ? 'แคปชันเหมือนเดิม' : 'แคปชันเปลี่ยน'} · ${filesChange(shown.files, files)}`}
      </p>
      {shown === undefined || before === undefined ? null : (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className={`${GO_CLASS} cursor-pointer`}
          >
            <Icon path={open ? ICON.close : ICON.compare} />
            {open ? 'ซ่อนรอบก่อน' : 'เทียบกับรอบก่อน'}
          </button>
          {open ? (
            <div className="space-y-4 border-t border-line pt-3">
              <CompareFiles before={shown.files} now={files} folder={folder} />
              <div className="space-y-1.5">
                <p className="text-sm text-muted">แคปชัน (ขีดฆ่า = เอาออก, สีเขียว = เพิ่ม)</p>
                <CaptionDiff before={before} after={caption} />
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
