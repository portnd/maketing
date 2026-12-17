import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { isClientRole, portalBase } from '../../../server/portal/access';
import { load, requireApi } from '../../../server/request';
import { buttonClass } from '../../../ui/components';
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
      <header className="border-b border-slate-200 bg-white print:hidden">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
          <Link href={here} className="font-semibold">
            Agency OS
          </Link>
          <nav
            aria-label="เมนูหลัก"
            className="order-last flex w-full gap-5 overflow-x-auto text-sm whitespace-nowrap sm:order-none sm:w-auto [&>a]:py-2"
          >
            <Link href={here} className="text-slate-700 hover:text-slate-900">
              แบรนด์
            </Link>
            <Link href={`${here}/approvals`} className="text-slate-700 hover:text-slate-900">
              คิวอนุมัติ
            </Link>
            <Link href={portalBase(tenantId)} className="text-slate-700 hover:text-slate-900">
              มุมมองลูกค้า
            </Link>
            {membership.permissions.includes('member.read') ? (
              <Link href={`${here}/members`} className="text-slate-700 hover:text-slate-900">
                สมาชิก
              </Link>
            ) : null}
            {me.platformOperator ? (
              <Link href="/admin" className="text-slate-700 hover:text-slate-900">
                ผู้ดูแลแพลตฟอร์ม
              </Link>
            ) : null}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-sm">
            <span className="hidden text-slate-600 sm:inline">
              {membership.tenantName} · {roleLabel(membership.role)}
            </span>
            {me.memberships.length > 1 ? (
              <Link href="/" className="text-slate-600 hover:text-slate-900">
                เปลี่ยนลูกค้า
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
      <main className="mx-auto max-w-[1400px] px-4 py-7">{children}</main>
    </div>
  );
}
