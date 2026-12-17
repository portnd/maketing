import Link from 'next/link';
import type { ReactNode } from 'react';
import { portalAccess, portalBase } from '../../../../server/portal/access';
import { currentMe, membershipOf } from '../../../../server/request';
import { buttonClass } from '../../../../ui/components';
import { roleLabel } from '../../../../ui/labels';
import { PreviewBanner } from '../../../../ui/portal-view';

/**
 * The Client Portal's shell (ADR 0039): the client's company, sign-out, and for agency staff a
 * banner that they are previewing with their own permissions. Narrow and simple for phones.
 */
export default async function PortalLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string }>;
}): Promise<ReactNode> {
  const { tenantId } = await params;
  const membership = await membershipOf(tenantId);
  const me = await currentMe();
  const access = portalAccess(membership);

  return (
    <div className="min-h-screen">
      {access.preview ? (
        <PreviewBanner role={roleLabel(membership.role)} consoleHref={`/t/${tenantId}`} />
      ) : null}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <Link href={portalBase(tenantId)} className="font-semibold break-words">
            {membership.tenantName}
          </Link>
          <span className="hidden text-xs text-slate-500 sm:inline">
            พอร์ทัลลูกค้า · {roleLabel(membership.role)}
          </span>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {membership.permissions.includes('member.read') ? (
              <Link
                href={`${portalBase(tenantId)}/members`}
                className="text-slate-600 hover:text-slate-900"
              >
                ทีม
              </Link>
            ) : null}
            {me.memberships.length > 1 ? (
              <Link href="/" className="text-slate-600 hover:text-slate-900">
                เปลี่ยนบัญชี
              </Link>
            ) : null}
            <form action="/auth/logout" method="post">
              <button type="submit" className={buttonClass('ghost')}>
                ออกจากระบบ
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
