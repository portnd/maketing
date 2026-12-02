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
            <EmptyState>ยังไม่มีโปรไฟล์ ร่างด้วย Claude จากเอกสารของแบรนด์ได้ (ดูวิธีทางขวา)</EmptyState>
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
      <Card title="ร่างโปรไฟล์ด้วย Claude">
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            ใน Claude (เว็บ เดสก์ท็อป หรือ Claude Code) ที่เชื่อม connector Agency OS แล้ว เลือก prompt{' '}
            <code>draft_brand_profile</code> หรือพิมพ์ว่า “ร่างโปรไฟล์แบรนด์นี้จากเอกสาร”
          </p>
          <p>
            Claude จะอ่านเอกสารทั้งหมดแล้วบันทึกเป็นฉบับร่างเวอร์ชันใหม่ในหน้านี้ ร่างต้องมีคนอนุมัติก่อนเอเจนต์จะนำไปใช้
          </p>
        </div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-slate-500">
            ให้ระบบร่างเอง (ต้องตั้งค่า API key ของ Anthropic บนเซิร์ฟเวอร์)
          </summary>
          <div className="mt-3">
            <ActionButton
              action={requestExtractionAction.bind(null, tenantId, brandId)}
              label="เริ่มร่างจากเอกสาร"
              pendingLabel="กำลังเริ่ม…"
              explanation="ระบบจะอ่านเอกสารทั้งหมดของแบรนด์แล้วร่างโปรไฟล์เป็นเวอร์ชันใหม่ ใช้เวลาประมาณ 1–2 นาที ถ้าเซิร์ฟเวอร์ไม่มี API key งานจะล้มเหลวโดยไม่สร้างร่าง"
            />
          </div>
        </details>
      </Card>
    </div>
  );
}
