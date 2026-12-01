import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { addConnectionAction, setConnectionStatusAction } from '../../../../../actions';
import type { DataConnection } from '../../../../../../server/api/client';
import { load, requireApi, runtime } from '../../../../../../server/request';
import { Badge, Card, EmptyState } from '../../../../../../ui/components';
import { formatDateTime } from '../../../../../../ui/format';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import { AddConnectionForm } from '../../../../../../ui/forms/add-connection-form';
import { connectionStatusLabel, providerLabel } from '../../../../../../ui/labels';

export const metadata: Metadata = { title: 'ข้อมูลการตลาด' };

const STATUS_TONE = {
  active: 'success',
  paused: 'neutral',
  needs_attention: 'danger',
  revoked: 'neutral',
} as const;

function ServiceAccount({ email }: { readonly email: string | undefined }): ReactNode {
  return email === undefined ? (
    <span className="text-red-700">(service account ของเอเจนซี่)</span>
  ) : (
    <code className="rounded bg-slate-100 px-1 break-all">{email}</code>
  );
}

function progress(connection: DataConnection): string {
  if (connection.syncedThrough === undefined) {
    return `รอดึงข้อมูลครั้งแรก (ย้อนหลังถึง ${connection.historyStart})`;
  }
  return `มีข้อมูลถึงวันที่ ${connection.syncedThrough} · ซิงก์ล่าสุด ${formatDateTime(connection.lastSyncedAt)}`;
}

export default async function DataConnectionsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/data`;
  const api = await requireApi(here);
  const connections = await load(here, () => api.listConnections(tenantId, brandId));
  const serviceAccount = runtime().config.GOOGLE_SERVICE_ACCOUNT_EMAIL;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <Card title="แหล่งข้อมูลที่เชื่อมไว้">
          <p className="mb-4 text-sm text-slate-600">
            ระบบดึงข้อมูลจากบัญชีของแบรนด์ทุกชั่วโมงมาเก็บไว้ ให้ทีมและ AI วิเคราะห์ได้โดยไม่ต้องเข้าแพลตฟอร์มเอง
          </p>
          {connections.length === 0 ? (
            <EmptyState>ยังไม่ได้เชื่อมแหล่งข้อมูล เริ่มจาก Search Console ทางขวา</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {connections.map((connection) => (
                <li key={connection.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{providerLabel(connection.provider)}</span>
                    <Badge tone={STATUS_TONE[connection.status]}>
                      {connectionStatusLabel(connection.status)}
                    </Badge>
                  </div>
                  <p className="text-sm break-all text-slate-700">{connection.externalAccount}</p>
                  <p className="text-xs text-slate-500">{progress(connection)}</p>
                  {connection.lastError === undefined ? null : (
                    <p className="text-xs text-red-700">ปัญหาล่าสุด: {connection.lastError}</p>
                  )}
                  {connection.status === 'active' ? (
                    <ActionButton
                      action={setConnectionStatusAction.bind(
                        null,
                        tenantId,
                        brandId,
                        connection.id,
                        'paused',
                      )}
                      label="หยุดดึงข้อมูล"
                      pendingLabel="กำลังหยุด…"
                    />
                  ) : null}
                  {connection.status === 'paused' || connection.status === 'needs_attention' ? (
                    <ActionButton
                      action={setConnectionStatusAction.bind(
                        null,
                        tenantId,
                        brandId,
                        connection.id,
                        'active',
                      )}
                      label={connection.status === 'paused' ? 'ดึงข้อมูลต่อ' : 'แก้สิทธิ์แล้ว ลองใหม่'}
                      pendingLabel="กำลังเริ่ม…"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="space-y-6 lg:col-span-2">
        {serviceAccount === undefined ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            ยังไม่ได้ตั้งค่า service account ของเอเจนซี่ ระบบจะเชื่อมได้ แต่ยังดึงข้อมูลไม่ได้จนกว่าจะตั้งค่า
          </p>
        ) : null}
        <Card title="เชื่อม Google Search Console">
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>เปิด Search Console ของแบรนด์ แล้วไปที่ การตั้งค่า → ผู้ใช้และสิทธิ์</li>
            <li>
              เพิ่มผู้ใช้ <ServiceAccount email={serviceAccount} /> สิทธิ์ &quot;จำกัด&quot; ก็พอ
            </li>
            <li>คัดลอกชื่อ property มาวางด้านล่าง</li>
          </ol>
          <AddConnectionForm
            action={addConnectionAction.bind(null, tenantId, brandId, 'search_console')}
            id="search-console-property"
            label="Property ของ Search Console"
            hint="เช่น sc-domain:example.com หรือ https://www.example.com/"
            submitLabel="เชื่อม Search Console"
          />
        </Card>
        <Card title="เชื่อม Google Analytics 4">
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>เปิด GA4 ของแบรนด์ แล้วไปที่ ผู้ดูแลระบบ → การจัดการสิทธิ์เข้าถึงพร็อพเพอร์ตี</li>
            <li>
              เพิ่มผู้ใช้ <ServiceAccount email={serviceAccount} /> บทบาท &quot;ผู้มีสิทธิ์อ่าน&quot; (Viewer)
            </li>
            <li>คัดลอก Property ID (ตัวเลข) จาก รายละเอียดพร็อพเพอร์ตี มาวางด้านล่าง</li>
          </ol>
          <AddConnectionForm
            action={addConnectionAction.bind(null, tenantId, brandId, 'ga4')}
            id="ga4-property"
            label="Property ID ของ GA4"
            hint="ตัวเลข เช่น 123456789 (ไม่ใช่ Measurement ID ที่ขึ้นต้นด้วย G-)"
            submitLabel="เชื่อม GA4"
          />
        </Card>
        <Card title="เชื่อม Meta Ads (Facebook / Instagram)">
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>
              ใน Business Settings ของแบรนด์ สร้าง System User แล้วมอบสิทธิ์ดูบัญชีโฆษณา (View performance)
            </li>
            <li>สร้าง token ของ System User นั้น เลือกสิทธิ์ ads_read อย่างเดียว</li>
            <li>วางเลขบัญชีโฆษณาและ token ด้านล่าง token จะถูกเข้ารหัสทันทีและไม่มีใครเห็นได้อีก</li>
          </ol>
          <AddConnectionForm
            action={addConnectionAction.bind(null, tenantId, brandId, 'meta_ads')}
            id="meta-ad-account"
            label="เลขบัญชีโฆษณา Meta"
            hint="เช่น act_1234567890 (ดูได้ใน Ads Manager)"
            submitLabel="เชื่อม Meta Ads"
            token={{
              id: 'meta-access-token',
              label: 'Access token ของ System User',
              hint: 'สิทธิ์ ads_read เท่านั้น ห้ามใช้ token ส่วนตัวของพนักงาน',
            }}
          />
        </Card>
      </div>
    </div>
  );
}
