import Link from 'next/link';
import type { ReactNode } from 'react';
import { brandMenus } from '../../../../../server/brand/navigation';
import { portalBrandPath } from '../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../server/request';
import { BrandMark, BrandMenu, BrandPages } from '../../../../../ui/brand-nav';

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
    <div className="mx-auto w-full max-w-[1500px] px-[clamp(16px,3vw,44px)] pb-32 print:p-0">
      <div className="mb-1.5 print:hidden">
        <BrandMark name={brand.name}>
          <Link href={portalBrandPath(tenantId, brandId)} className="hover:text-ink">
            ดูแบบที่ลูกค้าเห็น
          </Link>
        </BrandMark>
      </div>
      <BrandPages menus={menus} />
      {children}
      <BrandMenu menus={menus} waiting={waiting.length} />
    </div>
  );
}
