import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type { InviteState } from '../server/actions/provisioning-handlers';
import type { MemberRole, Members } from '../server/api/provisioning-client';
import { Badge, Card, EmptyState } from './components';
import { formatDate, formatDateTime } from './format';
import { roleLabel } from './labels';
import { ConfirmButton, InviteMemberForm, MemberRoleForm } from './forms/provisioning-forms';
import type { FormAction } from './forms/use-action-form';

/** The actions a members page binds per row (ADR 0048); the API checks each call again. */
export interface MembersActions {
  readonly invite: FormAction<InviteState>;
  readonly changeRole: (membershipId: string) => FormAction<FormState>;
  readonly remove: (membershipId: string) => FormAction<FormState>;
  readonly revoke: (invitationId: string) => FormAction<FormState>;
}

const INVITATION_STATUS: Readonly<Record<string, string>> = {
  pending: 'รอตอบรับ',
  expired: 'หมดอายุ',
  accepted: 'ตอบรับแล้ว',
  revoked: 'ยกเลิกแล้ว',
};

/**
 * A tenant's people and open invite links. Controls appear only for the roles the viewer may
 * manage (`assignable`) and never on their own row; the API enforces both rules regardless.
 */
export function MembersPanel({
  members,
  viewerUserId,
  assignable,
  actions,
}: {
  readonly members: Members;
  readonly viewerUserId: string;
  /** Roles the viewer may grant, change or remove; empty means read-only. */
  readonly assignable: readonly MemberRole[];
  readonly actions?: MembersActions;
}): ReactNode {
  const manages = (role: MemberRole) => actions !== undefined && assignable.includes(role);
  return (
    <div className="space-y-6">
      {actions !== undefined && assignable.length > 0 ? (
        <Card title="เชิญสมาชิก">
          <p className="mb-3 text-sm text-slate-600">
            ระบบสร้างลิงก์เชิญที่ใช้ได้ครั้งเดียวภายใน 72 ชั่วโมง คัดลอกแล้วส่งให้ผู้รับเอง (ยังไม่มีการส่งอีเมล)
          </p>
          <InviteMemberForm action={actions.invite} roles={assignable} />
        </Card>
      ) : null}

      <Card title={`สมาชิก (${String(members.members.length)})`}>
        {members.members.length === 0 ? (
          <EmptyState>ยังไม่มีสมาชิก</EmptyState>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 font-medium">ชื่อ</th>
                <th className="py-2 font-medium">อีเมล</th>
                <th className="py-2 font-medium">บทบาท</th>
                <th className="py-2 font-medium">เข้าร่วม</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">จัดการ</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.members.map((member) => {
                const editable = member.userId !== viewerUserId && manages(member.role);
                return (
                  <tr key={member.id}>
                    <td className="py-2 pr-3">
                      {member.displayName}
                      {member.userId === viewerUserId ? (
                        <span className="ml-2 text-xs text-slate-500">(คุณ)</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 break-all text-slate-600">{member.email}</td>
                    <td className="py-2 pr-3">
                      {editable && actions ? (
                        <MemberRoleForm
                          action={actions.changeRole(member.id)}
                          idPrefix={`member-${member.id}`}
                          roles={assignable}
                          current={member.role}
                        />
                      ) : (
                        roleLabel(member.role)
                      )}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{formatDate(member.joinedAt)}</td>
                    <td className="py-2">
                      {editable && actions ? (
                        <ConfirmButton
                          action={actions.remove(member.id)}
                          label="นำออก"
                          pendingLabel="กำลังนำออก…"
                          confirmation={`นำ ${member.displayName} ออกจาก workspace นี้?`}
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="ลิงก์เชิญที่ยังไม่ถูกใช้">
        {members.invitations.length === 0 ? (
          <EmptyState>ไม่มีลิงก์เชิญค้างอยู่</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {members.invitations.map((invitation) => (
              <li key={invitation.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="break-all">{invitation.email}</span>
                <span className="text-slate-600">{roleLabel(invitation.role)}</span>
                <Badge tone={invitation.status === 'pending' ? 'info' : 'neutral'}>
                  {INVITATION_STATUS[invitation.status] ?? invitation.status}
                </Badge>
                <span className="text-xs text-slate-500">
                  หมดอายุ {formatDateTime(invitation.expiresAt)}
                </span>
                {manages(invitation.role) && actions ? (
                  <span className="ml-auto">
                    <ConfirmButton
                      action={actions.revoke(invitation.id)}
                      label="ยกเลิกลิงก์"
                      pendingLabel="กำลังยกเลิก…"
                      confirmation={`ยกเลิกลิงก์เชิญของ ${invitation.email}?`}
                    />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
