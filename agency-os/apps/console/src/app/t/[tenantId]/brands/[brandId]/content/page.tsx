import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  countStages,
  inStage,
  parseStage,
  STAGE_LABEL,
  stageOf,
} from '../../../../../../server/content/stages';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { buttonClass, Card, EmptyState } from '../../../../../../ui/components';
import { PieceGrid } from '../../../../../../ui/content-cards';
import { mediaFolder } from '../../../../../../ui/content-media';
import { PostingProblems } from '../../../../../../ui/content-publishing';
import { ContentArchive } from '../../../../../../ui/content-view';

export const metadata: Metadata = { title: 'คอนเทนต์' };

/**
 * The work in hand (ADR 0055): pieces as pictures, by the step they are at. Finished files have
 * their own page; AI work arrives here from Claude over MCP and a person looks at each piece.
 */
export default async function ContentPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const query = await searchParams;
  const archived = query['status'] === 'archived';
  const stage = parseStage(query['stage']);
  const base = `/t/${tenantId}/brands/${brandId}/content`;
  const [api, { permissions }] = await Promise.all([requireApi(base), membershipOf(tenantId)]);
  const [items, channels] = await load(base, () =>
    Promise.all([
      api.listContent(tenantId, brandId, archived ? 'archived' : undefined),
      api.contentPublishing.channels(tenantId, brandId),
    ]),
  );
  const itemHref = (id: string) => `${base}/${id}`;
  if (archived) {
    return (
      <Card title="คอนเทนต์ในคลัง">
        <ContentArchive items={items} itemHref={itemHref} />
        <Link href={base} className={`${buttonClass('secondary')} mt-4`}>
          กลับไปงานที่ทำอยู่
        </Link>
      </Card>
    );
  }
  const counts = countStages(items);
  const inHand = items.filter((item) => stageOf(item.status) !== 'ready');
  const shown = stage === undefined ? inHand : inStage(items, stage);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-3xl font-bold">คอนเทนต์</h2>
        {permissions.includes('content.write') ? (
          <Link href={`${base}/new`} className={buttonClass('primary')}>
            สั่งผลิตชิ้นใหม่
          </Link>
        ) : null}
      </div>
      {channels.problems.length === 0 ? null : (
        <Card title="โพสต์ที่ต้องดู">
          <PostingProblems problems={channels.problems} itemHref={itemHref} />
        </Card>
      )}
      <nav aria-label="ขั้นของงาน" className="flex flex-wrap gap-2">
        {([undefined, 'team', 'client', 'fix', 'making'] as const).map((step) => (
          <Link
            key={step ?? 'all'}
            href={step === undefined ? base : `${base}?stage=${step}`}
            aria-current={step === stage ? 'page' : undefined}
            className={`flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm ${
              step === stage
                ? 'border-slate-900 bg-slate-900 font-semibold text-white'
                : 'border-slate-300 hover:border-slate-900'
            }`}
          >
            {step === undefined ? 'ทั้งหมด' : STAGE_LABEL[step]}
            <span className="tabular-nums">
              {step === undefined ? inHand.length : counts[step]}
            </span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <EmptyState>
          {stage === undefined ? 'ยังไม่มีงานที่ทำอยู่ เริ่มจากสั่งผลิตชิ้นใหม่' : 'ไม่มีงานในขั้นนี้'}
        </EmptyState>
      ) : (
        <PieceGrid
          items={shown}
          itemHref={itemHref}
          folder={mediaFolder(tenantId, brandId)}
          label="งานที่ทำอยู่"
        />
      )}
      <p className="text-sm">
        <Link href={`${base}?status=archived`} className="text-slate-600 underline">
          ดูงานที่เก็บเข้าคลัง
        </Link>
      </p>
    </div>
  );
}
