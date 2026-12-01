import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { load, requireApi } from '../server/request';
import { Card, EmptyState } from '../ui/components';
import { roleLabel } from '../ui/labels';

export const metadata: Metadata = { title: 'เลือก tenant' };

/** Home: straight to the only tenant, or a choice when the user belongs to several. */
export default async function HomePage(): Promise<ReactNode> {
  const api = await requireApi('/');
  const me = await load('/', () => api.me());
  const [only] = me.memberships;
  if (me.memberships.length === 1 && only !== undefined) redirect(`/t/${only.tenantId}`);

  return (
    <main className="mx-auto mt-16 max-w-xl px-4">
      <h1 className="mb-6 text-2xl font-semibold">เลือก tenant</h1>
      <Card>
        {me.memberships.length === 0 ? (
          <EmptyState>บัญชีนี้ยังไม่ได้รับสิทธิ์เข้าถึง tenant ใด กรุณาติดต่อผู้ดูแลระบบ</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {me.memberships.map((membership) => (
              <li key={membership.tenantId}>
                <Link
                  href={`/t/${membership.tenantId}`}
                  className="flex items-center justify-between py-3 hover:text-slate-600"
                >
                  <span className="font-medium">{membership.tenantName}</span>
                  <span className="text-xs text-slate-500">{roleLabel(membership.role)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  );
}
