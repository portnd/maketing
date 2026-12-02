import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { saveIcpAction } from '../../../../../../actions';
import { load, requireApi } from '../../../../../../../server/request';
import { Card } from '../../../../../../../ui/components';
import { IcpForm } from '../../../../../../../ui/forms/pipeline-forms';

export const metadata: Metadata = { title: 'ICP' };

/**
 * The Ideal Customer Profile: which organisations to look for and whom to reach there. The chat
 * reads it (get_icp) when it researches accounts; the probabilities weight the forecast.
 */
export default async function IcpPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/pipeline/icp`;
  const api = await requireApi(here);
  const settings = await load(here, () => api.pipeline.getSettings(tenantId, brandId));

  return (
    <Card title="ลูกค้าองค์กรในอุดมคติ (ICP)">
      {settings.configured ? null : (
        <p className="mb-4 text-sm text-slate-600">ยังไม่ได้ตั้งค่า ระบบใช้ค่าเริ่มต้นอยู่</p>
      )}
      <IcpForm settings={settings} action={saveIcpAction.bind(null, tenantId, brandId)} />
    </Card>
  );
}
