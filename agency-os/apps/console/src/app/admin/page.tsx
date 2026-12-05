import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { assignableRoles, microsToUsd } from '../../server/actions/provisioning-handlers';
import { currentMe, load, requireApi } from '../../server/request';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '../../ui/components';
import { formatDateTime } from '../../ui/format';
import {
  BudgetForm,
  ConfirmButton,
  CreateTenantForm,
  InviteMemberForm,
} from '../../ui/forms/provisioning-forms';
import {
  createTenantAction,
  operatorInviteAction,
  setBudgetAction,
  setTenantStatusAction,
} from '../provisioning-actions';

export const metadata: Metadata = { title: 'ผู้ดูแลแพลตฟอร์ม' };

const STATUS: Readonly<Record<string, string>> = {
  active: 'ใช้งาน',
  suspended: 'ระงับ',
  offboarded: 'ปิดถาวร',
};

/**
 * Platform administration (ADR 0048), for platform operators only: every client workspace, its
 * monthly AI budget and status, creating a workspace and inviting its first people. Everyone else
 * gets the not-found page; the API refuses them anyway.
 */
export default async function AdminPage(): Promise<ReactNode> {
  const me = await currentMe();
  if (!me.platformOperator) notFound();
  const api = await requireApi('/admin');
  const tenants = await load('/admin', () => api.platform.listTenants());
  const roles = assignableRoles('platform_operator');

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <PageHeader
        title="ผู้ดูแลแพลตฟอร์ม"
        description="สร้าง workspace ให้ลูกค้าแต่ละราย ตั้งงบ AI ต่อเดือน และเชิญคนเข้าร่วมด้วยลิงก์ที่ใช้ได้ครั้งเดียว"
        actions={
          <Link href="/" className={buttonClass('ghost')}>
            กลับหน้าหลัก
          </Link>
        }
      />
      <div className="space-y-6">
        <Card title="สร้าง workspace ใหม่">
          <CreateTenantForm action={createTenantAction} roles={roles} />
        </Card>
        <Card title={`Workspace ทั้งหมด (${String(tenants.items.length)})`}>
          {tenants.items.length === 0 ? (
            <EmptyState>ยังไม่มี workspace</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {tenants.items.map((tenant) => (
                <li key={tenant.id} className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-medium">{tenant.name}</span>
                    <span className="font-mono text-xs text-slate-500">{tenant.slug}</span>
                    <Badge tone={tenant.status === 'active' ? 'success' : 'warning'}>
                      {STATUS[tenant.status] ?? tenant.status}
                    </Badge>
                    <span className="text-xs text-slate-500">
                      สร้างเมื่อ {formatDateTime(tenant.createdAt)}
                    </span>
                    <span className="text-xs text-slate-600">
                      งบ/เดือน:{' '}
                      {tenant.budget
                        ? `USD ${microsToUsd(tenant.budget.monthlyCapMicros)}`
                        : 'ยังไม่ตั้ง (งานที่มีค่าใช้จ่ายถูกปิด)'}
                    </span>
                    {tenant.status !== 'offboarded' ? (
                      <span className="ml-auto">
                        <ConfirmButton
                          action={setTenantStatusAction.bind(null, tenant.id)}
                          name="status"
                          value={tenant.status === 'active' ? 'suspended' : 'active'}
                          label={tenant.status === 'active' ? 'ระงับ' : 'เปิดใช้อีกครั้ง'}
                          pendingLabel="กำลังบันทึก…"
                          confirmation={
                            tenant.status === 'active'
                              ? `ระงับ ${tenant.name}? สมาชิกจะเข้าใช้งานไม่ได้จนกว่าจะเปิดอีกครั้ง`
                              : `เปิดใช้ ${tenant.name} อีกครั้ง?`
                          }
                        />
                      </span>
                    ) : null}
                  </div>
                  <details className="rounded-md border border-slate-200 p-3">
                    <summary className="cursor-pointer text-sm text-slate-700">
                      ตั้งงบ / เชิญคน
                    </summary>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      <BudgetForm
                        action={setBudgetAction.bind(null, tenant.id)}
                        idPrefix={`budget-${tenant.id}`}
                        {...(tenant.budget && {
                          current: microsToUsd(tenant.budget.monthlyCapMicros),
                        })}
                      />
                      <InviteMemberForm
                        action={operatorInviteAction.bind(null, tenant.id)}
                        roles={roles}
                        idPrefix={`invite-${tenant.id}`}
                      />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
          {tenants.nextAfter === undefined ? null : (
            <p className="mt-3 text-xs text-slate-500">แสดง 100 รายการแรก (เรียงตาม slug)</p>
          )}
        </Card>
      </div>
    </main>
  );
}
