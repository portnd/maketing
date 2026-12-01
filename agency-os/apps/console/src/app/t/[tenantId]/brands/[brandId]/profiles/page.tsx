import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { requestExtractionAction } from '../../../../../../app/actions';
import { load, requireApi } from '../../../../../../server/request';
import { Badge, Card, EmptyState } from '../../../../../../ui/components';
import { formatDateTime } from '../../../../../../ui/format';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import { actorLabel, profileStatusLabel } from '../../../../../../ui/labels';

export const metadata: Metadata = { title: 'โปรไฟล์แบรนด์' };

const STATUS_TONE = { draft: 'warning', approved: 'success', superseded: 'neutral' } as const;

export default async function ProfilesPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}`;
  const here = `${base}/profiles`;
  const api = await requireApi(here);
  const profiles = await load(here, () => api.listProfiles(tenantId, brandId));

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <Card title="เวอร์ชันของโปรไฟล์">
          {profiles.length === 0 ? (
            <EmptyState>ยังไม่มีโปรไฟล์ ให้ AI ร่างจากเอกสารของแบรนด์ได้ทางขวา</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {profiles.map((profile) => (
                <li key={profile.version}>
                  <Link
                    href={`${here}/${String(profile.version)}`}
                    className="flex flex-wrap items-center gap-3 py-3 hover:text-slate-600"
                  >
                    <span className="font-medium">เวอร์ชัน {profile.version}</span>
                    <Badge tone={STATUS_TONE[profile.status]}>
                      {profileStatusLabel(profile.status)}
                    </Badge>
                    <span className="ml-auto text-xs text-slate-500">
                      สร้างโดย {actorLabel(profile.createdBy.type)} ·{' '}
                      {formatDateTime(profile.createdAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title="ให้ AI ร่างโปรไฟล์">
        <ActionButton
          action={requestExtractionAction.bind(null, tenantId, brandId)}
          label="เริ่มร่างจากเอกสาร"
          pendingLabel="กำลังเริ่ม…"
          explanation="AI จะอ่านเอกสารทั้งหมดของแบรนด์แล้วร่างโปรไฟล์เป็นเวอร์ชันใหม่ ใช้เวลาประมาณ 1–2 นาที ร่างที่ได้ต้องมีคนอนุมัติก่อนเอเจนต์จะนำไปใช้"
        />
      </Card>
    </div>
  );
}
