import type { ReactNode } from 'react';
import type { PageTwoKeyword } from '../server/api/client';
import { formatNumber } from './format';

const PERCENT = new Intl.NumberFormat('th-TH', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const POSITION = new Intl.NumberFormat('th-TH', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** The page itself, without the site's scheme and host, for a narrow table cell. */
export function pagePath(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

/** Page-two search terms, biggest estimated gain first (the order the API returns). */
export function PageTwoTable({
  items,
  targetPosition,
}: {
  readonly items: readonly PageTwoKeyword[];
  readonly targetPosition: number;
}): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">คำค้นที่อยู่หน้า 2 ของ Google</caption>
        <thead className="border-b border-line text-xs text-muted">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              คำค้น
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              หน้าเว็บ
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              ตำแหน่ง
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              การแสดงผล
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              คลิก
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              CTR
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              คลิกที่อาจได้เพิ่ม (อันดับ {targetPosition})
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item) => (
            <tr key={`${item.query}\u001f${item.page}`}>
              <th scope="row" className="py-2 pr-3 font-medium break-words text-ink">
                {item.query}
              </th>
              <td className="max-w-xs py-2 pr-3 break-all text-muted">
                <a
                  href={item.page}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-muted hover:decoration-muted"
                >
                  {pagePath(item.page)}
                </a>
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">
                {POSITION.format(item.position)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">
                {formatNumber(item.impressions)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(item.clicks)}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{PERCENT.format(item.ctr)}</td>
              <td className="py-2 text-right font-semibold text-ok tabular-nums">
                +{formatNumber(item.potentialClicks)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
