import Link from 'next/link';
import type { ReactNode } from 'react';
import { portalAccess, portalBase, portalNav } from '../../../../../../server/portal/access';
import { load, membershipOf, requireApi } from '../../../../../../server/request';

/** One brand in the portal: its name and the sections the user may open. */
export default async function PortalBrandLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/portal/t/${tenantId}/brands/${brandId}`;
  const membership = await membershipOf(tenantId);
  const api = await requireApi(here);
  const brand = await load(here, () => api.getBrand(tenantId, brandId));
  const nav = portalNav(tenantId, brandId, portalAccess(membership));

  return (
    <>
      <p className="mb-1 text-sm">
        <Link href={portalBase(tenantId)} className="text-slate-500 hover:text-slate-800">
          แบรนด์
        </Link>
      </p>
      <h1 className="mb-4 text-2xl font-semibold break-words">{brand.name}</h1>
      <nav
        aria-label="ส่วนของพอร์ทัล"
        className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200"
      >
        {nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="-mb-px shrink-0 border-b-2 border-transparent px-4 py-2 text-sm whitespace-nowrap text-slate-600 hover:border-slate-300 hover:text-slate-900"
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
