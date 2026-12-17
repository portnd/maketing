import Link from 'next/link';
import type { ReactNode } from 'react';
import { brandMenus } from '../../../../../server/brand/navigation';
import { portalBrandPath } from '../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../server/request';
import { BrandMenu, BrandPages } from '../../../../../ui/brand-nav';

/** One brand (ADR 0056): its six menus and the tools it uses, with the open menu's pages. */
export default async function BrandLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}`;
  const [api, { permissions }] = await Promise.all([requireApi(base), membershipOf(tenantId)]);
  const [brand, waiting] = await load(base, () =>
    Promise.all([
      api.getBrand(tenantId, brandId),
      permissions.includes('content.draft.read')
        ? api.listContent(tenantId, brandId, 'in_review')
        : [],
    ]),
  );
  const menus = brandMenus(base, brand.tools, permissions);
  return (
    <div className="gap-9 lg:grid lg:grid-cols-[216px_minmax(0,1fr)]">
      <aside className="mb-6 rounded-xl bg-slate-100 p-3 lg:sticky lg:top-4 lg:mb-0 lg:self-start print:hidden">
        <div className="mb-2 px-3 py-2">
          <h1 className="text-lg leading-snug font-bold break-words">{brand.name}</h1>
          <p className="text-sm">
            <Link
              href={portalBrandPath(tenantId, brandId)}
              className="text-slate-600 underline hover:text-slate-900"
            >
              ดูแบบที่ลูกค้าเห็น
            </Link>
          </p>
        </div>
        <BrandMenu menus={menus} waiting={waiting.length} />
      </aside>
      <div className="min-w-0">
        <BrandPages menus={menus} />
        {children}
      </div>
    </div>
  );
}
