import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { searchAction } from '../../../../../../app/actions';
import { Card } from '../../../../../../ui/components';
import { SearchPanel } from '../../../../../../ui/forms/search-panel';

export const metadata: Metadata = { title: 'ค้นหาใน Brand Brain' };

export default async function SearchPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  return (
    <Card title="ค้นหาจากเอกสารของแบรนด์">
      <p className="mb-4 text-sm text-slate-600">
        ค้นด้วยความหมาย ไม่ต้องตรงทุกคำ ผลลัพธ์คือส่วนของเอกสารที่ AI จะใช้อ้างอิงเวลาตอบคำถามเกี่ยวกับแบรนด์
      </p>
      <SearchPanel action={searchAction.bind(null, tenantId, brandId)} />
    </Card>
  );
}
