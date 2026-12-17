import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { setBrandToolsAction, setBusinessModelAction } from '../../../../../actions';
import { brandSettingsAccess } from '../../../../../../server/brand/access';
import { otherPages } from '../../../../../../server/brand/navigation';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { BusinessModelSummary } from '../../../../../../ui/business-model-view';
import { Card } from '../../../../../../ui/components';
import { BrandToolsForm } from '../../../../../../ui/forms/brand-tools-form';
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
  const others = otherPages(
    `/t/${tenantId}/brands/${brandId}`,
    brand.tools,
    membership.permissions,
  );

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {access.setBusinessModel ? (
        <Card title="เครื่องมือที่แบรนด์นี้ใช้">
          <p className="mb-4 text-sm text-slate-600">
            เปิดเฉพาะที่ใช้จริง เมนูของทีมและของลูกค้าจะเปลี่ยนตาม ปิดแล้วข้อมูลเดิมยังอยู่ครบ
          </p>
          <BrandToolsForm
            action={setBrandToolsAction.bind(null, tenantId, brandId)}
            tools={brand.tools}
          />
        </Card>
      ) : null}
      {others.length === 0 ? null : (
        <Card title="หน้าที่ไม่ได้อยู่ในเมนู">
          <ul className="space-y-1 text-sm">
            {others.map((page) => (
              <li key={page.href}>
                <Link href={page.href} className="inline-flex min-h-9 items-center underline">
                  {page.label}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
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
