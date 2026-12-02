import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { load, requireApi } from '../../../../../../../../server/request';
import { Card } from '../../../../../../../../ui/components';
import { formatDateTime } from '../../../../../../../../ui/format';

export const metadata: Metadata = { title: 'ข้อมูลลูกค้า' };

/**
 * One customer's personal data, decrypted by the API for people with booking.customer.read; the
 * API records every opening in the audit log (ADR 0032 §5). Never cached (no-store).
 */
export default async function CustomerPage({
  params,
}: {
  readonly params: Promise<{
    readonly tenantId: string;
    readonly brandId: string;
    readonly customerId: string;
  }>;
}): Promise<ReactNode> {
  const { tenantId, brandId, customerId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}/booking`;
  const here = `${base}/customers/${customerId}`;
  const api = await requireApi(here);
  const customer = await load(here, () => api.getCustomer(tenantId, brandId, customerId));
  const rows: readonly (readonly [string, string | undefined])[] = [
    ['ชื่อ', customer.name],
    ['เบอร์โทร', customer.phone],
    ['LINE ID', customer.lineId],
    ['ที่อยู่', customer.address],
  ];

  return (
    <div className="space-y-6">
      <p className="text-sm">
        <Link href={base} className="text-slate-500 hover:text-slate-800">
          ← กลับไปรายการจอง
        </Link>
      </p>
      <Card title="ข้อมูลลูกค้า">
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ข้อมูลส่วนบุคคล (PDPA): ใช้เพื่อติดต่อและไปให้บริการเท่านั้น การเปิดดูครั้งนี้ถูกบันทึกไว้แล้ว
        </p>
        <dl className="grid gap-2 sm:grid-cols-[8rem_1fr]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-sm text-slate-500">{label}</dt>
              <dd className="text-sm whitespace-pre-line text-slate-900">{value ?? '-'}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-slate-500">บันทึกเมื่อ {formatDateTime(customer.createdAt)}</p>
      </Card>
    </div>
  );
}
