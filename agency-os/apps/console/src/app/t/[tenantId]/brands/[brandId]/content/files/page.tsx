import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { hasUse, inStage, parseFileUse } from '../../../../../../../server/content/stages';
import { load, requireApi } from '../../../../../../../server/request';
import { EmptyState } from '../../../../../../../ui/components';
import { mediaFolder } from '../../../../../../../ui/content-media';
import { ReadyFiles } from '../../../../../../../ui/ready-files';

export const metadata: Metadata = { title: 'ไฟล์พร้อมใช้' };

const FILTERS = [
  [undefined, 'ทั้งหมด'],
  ['clip', 'มีคลิป'],
  ['feed', 'มีภาพฟีด'],
  ['story', 'มีสตอรี่'],
] as const;

/** Approved work kept for this brand (ADR 0055): download a set, copy its caption, use it. */
export default async function ReadyFilesPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const use = parseFileUse((await searchParams)['use']);
  const content = `/t/${tenantId}/brands/${brandId}/content`;
  const here = `${content}/files`;
  const api = await requireApi(here);
  const ready = inStage(await load(here, () => api.listContent(tenantId, brandId)), 'ready');
  const shown = use === undefined ? ready : ready.filter((item) => hasUse(item, use));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold">ไฟล์พร้อมใช้</h2>
        <p className="mt-1 text-slate-600">อนุมัติแล้วทั้งหมด หยิบไปโพสต์หรือยิงโฆษณาได้เลย</p>
      </div>
      <nav aria-label="ชนิดไฟล์" className="flex flex-wrap gap-2">
        {FILTERS.map(([value, label]) => (
          <Link
            key={label}
            href={value === undefined ? here : `${here}?use=${value}`}
            aria-current={value === use ? 'page' : undefined}
            className={`flex min-h-11 items-center rounded-full border px-4 text-sm ${
              value === use
                ? 'border-slate-900 bg-slate-900 font-semibold text-white'
                : 'border-slate-300 hover:border-slate-900'
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <EmptyState>ยังไม่มีไฟล์ที่อนุมัติแล้ว</EmptyState>
      ) : (
        <ReadyFiles
          items={shown}
          itemHref={(id) => `${content}/${id}`}
          folder={mediaFolder(tenantId, brandId)}
        />
      )}
    </div>
  );
}
