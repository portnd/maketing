import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { load, requireApi } from '../../../../../../../server/request';
import { DossierDocument } from '../../../../../../../ui/launch-view';

export const metadata: Metadata = { title: 'Research Dossier' };

/**
 * The Research Dossier as one printable document (ADR 0044): a clean layout the browser prints
 * as is (navigation hidden by the print stylesheet); no script, no print dialog.
 */
export default async function DossierPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const launch = `/t/${tenantId}/brands/${brandId}/launch`;
  const api = await requireApi(`${launch}/dossier`);
  const dossier = await load(`${launch}/dossier`, () => api.launch.dossier(tenantId, brandId));
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <p className="no-print flex flex-wrap gap-4 text-sm">
        <Link href={launch} className="underline">
          กลับไปแท็บเปิดตัวเว็บ
        </Link>
        <a href={`${launch}/dossier/export?format=md`} className="underline">
          ดาวน์โหลด Markdown
        </a>
        <a href={`${launch}/dossier/export?format=csv`} className="underline">
          ดาวน์โหลด CSV
        </a>
      </p>
      <DossierDocument dossier={dossier} />
    </div>
  );
}
