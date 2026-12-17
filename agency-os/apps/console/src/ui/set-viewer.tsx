'use client';

import { useState, type ReactNode } from 'react';
import type { ContentMediaFile } from '../server/api/content-media-client';
import { FILE_USES, type FileUse } from '../server/content/stages';
import { Badge, EmptyState } from './components';
import { clipLength, originLabel } from './content-media';

const USE_LABEL: Readonly<Record<FileUse, string>> = {
  clip: 'คลิป',
  feed: 'ภาพฟีด',
  story: 'สตอรี่',
};

const EXTENSION: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

/**
 * A finished piece looked at one file at a time, large (ADR 0055): clip, feed images or stories,
 * as the approver decides on them. File names match the ones in the downloaded ZIP.
 */
export function SetViewer({
  files,
  folder,
  title,
  downloadable = false,
}: {
  readonly files: readonly ContentMediaFile[];
  readonly folder: string;
  readonly title: string;
  /** Only finished work is taken out of the system. */
  readonly downloadable?: boolean;
}): ReactNode {
  const groups = FILE_USES.map((use) => ({
    use,
    files: files.filter((file) => file.use === use),
  })).filter((group) => group.files.length > 0);
  const [chosen, setChosen] = useState<{ readonly use: FileUse; readonly index: number }>();
  const group = groups.find(({ use }) => use === chosen?.use) ?? groups[0];
  if (group === undefined) return <EmptyState>ยังไม่มีรูปหรือวิดีโอ</EmptyState>;
  const index = Math.min(chosen?.use === group.use ? chosen.index : 0, group.files.length - 1);
  const file = group.files[index];
  if (file === undefined) return null;
  const src = `${folder}/${file.id}`;
  const name = `${USE_LABEL[group.use]}ที่ ${String(index + 1)}`;
  const shown =
    'max-h-[62dvh] w-auto max-w-full rounded-[10px] shadow-[0_30px_90px_#000b] sm:max-h-[min(calc(100dvh-310px),860px)]';

  return (
    // The strip of thumbnails scrolls inside the viewer; it must not widen a phone's page.
    <section aria-label="ไฟล์ในชุดนี้" className="min-w-0 space-y-3.5">
      <div className="grid place-items-center">
        {file.kind === 'video' ? (
          <video
            key={file.id}
            controls
            playsInline
            preload="metadata"
            src={src}
            width={file.width}
            height={file.height}
            aria-label={`${title} ${name}`}
            className={shown}
          />
        ) : (
          <img
            src={src}
            width={file.width}
            height={file.height}
            alt={file.altText ?? `${title} ${name}`}
            className={shown}
          />
        )}
      </div>
      {group.files.length < 2 ? null : (
        <ul
          aria-label={`${USE_LABEL[group.use]}ทั้งหมด`}
          className="mx-auto flex w-max max-w-full gap-2 overflow-x-auto p-1 [scrollbar-width:none]"
        >
          {group.files.map((member, position) => (
            <li key={member.id} className="shrink-0">
              <button
                type="button"
                aria-label={`${USE_LABEL[group.use]}ที่ ${String(position + 1)}`}
                aria-pressed={position === index}
                onClick={() => {
                  setChosen({ use: group.use, index: position });
                }}
                className={`grid h-20 w-16 place-items-center overflow-hidden rounded-md border-2 ${
                  position === index
                    ? 'border-ink'
                    : 'border-transparent opacity-55 hover:opacity-100'
                }`}
              >
                {member.kind === 'video' ? (
                  <span className="text-sm">คลิป {position + 1}</span>
                ) : (
                  <img
                    src={`${folder}/${member.id}`}
                    alt=""
                    loading="lazy"
                    className="h-19 w-full object-cover"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {groups.length < 2 ? null : (
        <div
          role="group"
          aria-label="ชนิดไฟล์"
          className="relative mx-auto flex w-max max-w-full overflow-x-auto rounded-full border border-line bg-panel p-1"
        >
          {groups.map(({ use, files: members }) => (
            <button
              key={use}
              type="button"
              aria-pressed={use === group.use}
              onClick={() => {
                setChosen({ use, index: 0 });
              }}
              className={`min-h-11 shrink-0 cursor-pointer rounded-full px-[18px] whitespace-nowrap ${
                use === group.use ? 'bg-ink font-semibold text-paper' : 'text-muted hover:text-ink'
              }`}
            >
              {USE_LABEL[use]} {members.length}
            </button>
          ))}
        </div>
      )}
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-muted">
        {file.origin === 'ai_generated' ? (
          <Badge tone="warning">{originLabel(file.origin)}</Badge>
        ) : null}
        <span>
          {name} · {file.width}×{file.height}
          {file.durationMs === undefined ? '' : ` · ${clipLength(file.durationMs)} นาที`}
        </span>
        {downloadable ? (
          <a
            href={src}
            download={`${group.use}-${String(index + 1)}.${EXTENSION[file.mimeType] ?? 'bin'}`}
            className="font-medium text-accent underline"
          >
            ดาวน์โหลดไฟล์นี้
          </a>
        ) : null}
      </p>
    </section>
  );
}
