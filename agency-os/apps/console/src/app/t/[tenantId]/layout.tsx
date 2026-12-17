import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { isClientRole, portalBase } from '../../../server/portal/access';
import { load, requireApi } from '../../../server/request';
import { roleLabel } from '../../../ui/labels';

/**
 * Shell for one tenant: who is signed in, the tenant's sections, and sign-out. A client role is
 * sent to the Client Portal (ADR 0039): the console is the agency's workspace. The API still
 * authorizes every call; this only keeps each audience in the area built for it.
 */
export default async function TenantLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string }>;
}): Promise<ReactNode> {
  const { tenantId } = await params;
  const here = `/t/${tenantId}`;
  const api = await requireApi(here);
  const me = await load(here, () => api.me());
  const membership = me.memberships.find((item) => item.tenantId === tenantId);
  if (membership === undefined) notFound();
  if (isClientRole(membership.role)) redirect(portalBase(tenantId));

  return (
    <div className="min-h-screen">
      <header className="text-sm print:hidden">
        <div className="flex flex-wrap items-center gap-x-6 px-[clamp(16px,3vw,44px)] pt-1.5">
          <Link href={here} className="py-2 text-base font-semibold">
            Agency OS
          </Link>
          <nav
            aria-label="เมนูหลัก"
            className="order-last flex w-full gap-5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] sm:order-none sm:w-auto max-sm:in-[body:has(.dock)]:hidden [&>a]:py-2"
          >
            <Link href={here} className="text-muted hover:text-ink">
              แบรนด์
            </Link>
            <Link href={`${here}/approvals`} className="text-muted hover:text-ink">
              คิวอนุมัติ
            </Link>
            <Link href={portalBase(tenantId)} className="text-muted hover:text-ink">
              มุมมองลูกค้า
            </Link>
            {membership.permissions.includes('member.read') ? (
              <Link href={`${here}/members`} className="text-muted hover:text-ink">
                สมาชิก
              </Link>
            ) : null}
            {me.platformOperator ? (
              <Link href="/admin" className="text-muted hover:text-ink">
                ผู้ดูแลแพลตฟอร์ม
              </Link>
            ) : null}
          </nav>
          <div className="ml-auto flex items-center gap-4">
            <span className="hidden text-muted lg:inline">
              {membership.tenantName} · {roleLabel(membership.role)}
            </span>
            {me.memberships.length > 1 ? (
              <Link href="/" className="text-muted hover:text-ink">
                เปลี่ยนลูกค้า
              </Link>
            ) : null}
            <form action="/auth/logout" method="post">
              <button type="submit" className="min-h-11 cursor-pointer text-muted hover:text-ink">
                ออกจากระบบ
              </button>
            </form>
          </div>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
