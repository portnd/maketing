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
import { PortalTabs } from '../../../../../../ui/brand-nav';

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
      <p className="mb-1 text-sm">
        <Link href={portalBase(tenantId)} className="text-slate-500 hover:text-slate-800">
          แบรนด์
        </Link>
      </p>
      <h1 className="mb-4 text-3xl font-bold break-words">{brand.name}</h1>
      <PortalTabs
        items={nav}
        home={here}
        waiting={{ href: `${here}/approvals`, count: pendingCount(pending) }}
      />
      {children}
    </>
  );
}
