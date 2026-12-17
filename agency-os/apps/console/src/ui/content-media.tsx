import type { ReactNode } from 'react';
import type { ContentMediaFile } from '../server/api/content-media-client';
import { Badge } from './components';

/** The files of a post (ADR 0053), shown to the writer, the reviewer and the client. */

export const mediaFolder = (tenantId: string, brandId: string): string =>
  `/content-media/${tenantId}/${brandId}`;

const ORIGIN_LABEL: Readonly<Record<ContentMediaFile['origin'], string>> = {
  real: 'ภาพจริง',
  design: 'งานออกแบบ',
  ai_generated: 'สร้างด้วย AI',
};
export const originLabel = (origin: ContentMediaFile['origin']): string => ORIGIN_LABEL[origin];

/** `0:15`, `1:05`; a clip shorter than a second counts as one. */
export function clipLength(durationMs: number): string {
  const seconds = Math.max(1, Math.round(durationMs / 1_000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

export function MediaFigure({
  file,
  folder,
  position,
}: {
  readonly file: ContentMediaFile;
  readonly folder: string;
  readonly position?: number;
}): ReactNode {
  const src = `${folder}/${file.id}`;
  const name = file.altText ?? (position === undefined ? 'สื่อ' : `สื่อชิ้นที่ ${String(position)}`);
  const frame = 'max-h-96 w-full rounded-md bg-slate-100 object-contain';
  return (
    <figure className="space-y-1">
      {file.kind === 'video' ? (
        <video
          controls
          playsInline
          preload="metadata"
          src={src}
          width={file.width}
          height={file.height}
          aria-label={name}
          className={frame}
        />
      ) : (
        <img
          src={src}
          width={file.width}
          height={file.height}
          alt={name}
          loading="lazy"
          className={frame}
        />
      )}
      <figcaption className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Badge tone={file.origin === 'ai_generated' ? 'warning' : 'neutral'}>
          {originLabel(file.origin)}
        </Badge>
        {file.width}×{file.height}
        {file.durationMs === undefined ? '' : ` · ${clipLength(file.durationMs)} นาที`}
      </figcaption>
    </figure>
  );
}
