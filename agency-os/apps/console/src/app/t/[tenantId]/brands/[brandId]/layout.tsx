import Link from 'next/link';
import type { ReactNode } from 'react';
import { portalBrandPath } from '../../../../../server/portal/access';
import { load, requireApi } from '../../../../../server/request';
import { BusinessModelBadge } from '../../../../../ui/business-model-view';

/** One brand: its name, how it sells, and its sections (Brand Brain, content, growth, audiences, data, SEO, readiness, B2B pipeline, settings). */
export default async function BrandLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}`;
  const api = await requireApi(base);
  const brand = await load(base, () => api.getBrand(tenantId, brandId));
  const tabs = [
    { href: base, label: 'เอกสาร' },
    { href: `${base}/search`, label: 'ค้นหา' },
    { href: `${base}/profiles`, label: 'โปรไฟล์แบรนด์' },
    { href: `${base}/content`, label: 'คอนเทนต์' },
    { href: `${base}/feedback`, label: 'ช่องว่างความรู้' },
    { href: `${base}/growth`, label: 'เติบโต' },
    { href: `${base}/audience`, label: 'กลุ่มลูกค้า' },
    { href: `${base}/research`, label: 'วิจัยแบรนด์' },
    { href: `${base}/launch`, label: 'เปิดตัวเว็บ' },
    { href: `${base}/media`, label: 'โฆษณา' },
    { href: `${base}/local`, label: 'Local / รีวิว' },
    { href: `${base}/data`, label: 'ข้อมูลการตลาด' },
    { href: `${base}/seo`, label: 'โอกาส SEO' },
    { href: `${base}/readiness`, label: 'ความพร้อมของข้อมูล' },
    { href: `${base}/booking`, label: 'การจอง' },
    { href: `${base}/reports`, label: 'รายงาน' },
    { href: `${base}/pipeline`, label: 'ไปป์ไลน์ B2B' },
    { href: `${base}/settings`, label: 'ตั้งค่าแบรนด์' },
  ];
  return (
    <>
      <p className="mb-1 text-sm print:hidden">
        <Link href={`/t/${tenantId}`} className="text-slate-500 hover:text-slate-800">
          แบรนด์
        </Link>
        <span className="text-slate-400"> / </span>
      </p>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{brand.name}</h1>
          <BusinessModelBadge brand={brand} />
        </div>
        <Link
          href={portalBrandPath(tenantId, brandId)}
          className="text-sm text-slate-600 underline hover:text-slate-900"
        >
          ดูแบรนด์นี้ในมุมมองลูกค้า
        </Link>
      </div>
      <nav
        aria-label="ส่วนของแบรนด์"
        className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className="-mb-px shrink-0 border-b-2 border-transparent px-4 py-2 text-sm whitespace-nowrap text-slate-600 hover:border-slate-300 hover:text-slate-900"
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
