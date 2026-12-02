import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { setRequirementStatusAction } from '../../../../../actions';
import { load, requireApi } from '../../../../../../server/request';
import { ReadinessChecklist, ReadinessSummary } from '../../../../../../ui/readiness-view';

export const metadata: Metadata = { title: 'ความพร้อมของข้อมูล' };

/**
 * Data Readiness (ACTION_PLAN §8.13, ADR 0031): what each engine needs from the client, what is
 * already here and what to ask for next. Use it to onboard a brand and to track every blocker
 * with a status, an owner and evidence.
 */
export default async function ReadinessPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/readiness`;
  const api = await requireApi(here);
  const readiness = await load(here, () => api.getReadiness(tenantId, brandId));

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        รายการข้อมูลที่แต่ละส่วนของระบบต้องใช้ ส่วนที่มีป้าย &ldquo;ระบบตรวจเอง&rdquo; อัปเดตจากเอกสาร Brand Brain
        และการเชื่อมข้อมูลโดยอัตโนมัติ ส่วนอื่นให้ทีมบันทึกสถานะ ผู้รับผิดชอบ และหลักฐาน แต่ละส่วนพร้อมเริ่มงานเมื่อรายการ
        &ldquo;จำเป็น&rdquo; ครบ
      </p>
      <ReadinessSummary readiness={readiness} />
      <ReadinessChecklist
        readiness={readiness}
        actionFor={(key) => setRequirementStatusAction.bind(null, tenantId, brandId, key)}
      />
    </div>
  );
}
