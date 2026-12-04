import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { setBusinessModelAction } from '../../../../../actions';
import { brandSettingsAccess } from '../../../../../../server/brand/access';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { BusinessModelSummary } from '../../../../../../ui/business-model-view';
import { Card } from '../../../../../../ui/components';
import { BusinessModelForm } from '../../../../../../ui/forms/business-model-form';

export const metadata: Metadata = { title: 'ตั้งค่าแบรนด์' };

/**
 * Brand settings (ADR 0049): how the brand sells and which claim packs apply. Every engine reads
 * its playbook from these (conversions, guards, engine order and wording). Only people who sign
 * off the profile may change them; everyone else sees them.
 */
export default async function BrandSettingsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/settings`;
  const api = await requireApi(here);
  const [brand, membership] = await Promise.all([
    load(here, () => api.getBrand(tenantId, brandId)),
    membershipOf(tenantId),
  ]);
  const access = brandSettingsAccess(membership);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="รูปแบบธุรกิจและคำกล่าวอ้าง">
        <p className="mb-4 text-sm text-slate-600">
          ระบบใช้รูปแบบธุรกิจเลือก conversion ที่นับเป็น lead ลำดับการเตรียมระบบ และถ้อยคำชวนให้ติดต่อ
          ส่วนหมวดคำกล่าวอ้างกำหนดว่าต้องตรวจคำอ้างแบบไหน เช่น ผลทางการแพทย์ หรือการคืนทุนที่ต้องเป็นค่าประมาณ
        </p>
        <BusinessModelSummary brand={brand} />
      </Card>
      {access.setBusinessModel ? (
        <Card title="แก้ไขรูปแบบธุรกิจ">
          <BusinessModelForm
            action={setBusinessModelAction.bind(null, tenantId, brandId)}
            brand={brand}
          />
        </Card>
      ) : (
        <Card title="แก้ไขรูปแบบธุรกิจ">
          <p className="text-sm text-slate-600">
            เฉพาะผู้มีสิทธิ์อนุมัติโปรไฟล์แบรนด์เท่านั้นที่เปลี่ยนรูปแบบธุรกิจและหมวดคำกล่าวอ้างได้
          </p>
        </Card>
      )}
    </div>
  );
}
