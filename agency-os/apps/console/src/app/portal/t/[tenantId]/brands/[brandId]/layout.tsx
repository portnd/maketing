import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  portalAccess,
  portalBase,
  portalBrandPath,
  portalNav,
} from '../../../../../../server/portal/access';
import { pendingApprovals, pendingCount } from '../../../../../../server/portal/loaders';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { BrandMark, PortalTabs } from '../../../../../../ui/brand-nav';

/** One brand in the portal: its name and the sections the user may open. */
export default async function PortalBrandLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = portalBrandPath(tenantId, brandId);
  const access = portalAccess(await membershipOf(tenantId));
  const api = await requireApi(here);
  const [brand, pending] = await load(here, () =>
    Promise.all([
      api.getBrand(tenantId, brandId),
      pendingApprovals(api, tenantId, brandId, access),
    ]),
  );
  const nav = portalNav(tenantId, brandId, access, brand.tools);

  return (
    <>
      <BrandMark name={brand.name}>
        <Link href={portalBase(tenantId)} className="hover:text-ink">
          แบรนด์ทั้งหมด
        </Link>
      </BrandMark>
      {children}
      <PortalTabs
        items={nav}
        home={here}
        waiting={{ href: `${here}/approvals`, count: pendingCount(pending) }}
      />
    </>
  );
}
