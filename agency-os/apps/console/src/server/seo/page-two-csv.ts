import type { PageTwoReport } from '../api/client';

/** Excel opens UTF-8 CSV as Thai only with a byte-order mark. */
const BOM = '﻿';

/**
 * A cell a spreadsheet would run as a formula (CSV injection, OWASP): search terms come from
 * strangers typing into Google, so `=HYPERLINK(...)` is a real possibility.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number): string {
  const text = String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

const HEADER = ['คำค้น', 'หน้าเว็บ', 'ตำแหน่งเฉลี่ย', 'การแสดงผล', 'คลิก', 'CTR (%)', 'คลิกที่อาจได้เพิ่ม'];

/** The page-two report as a CSV file for the client, in the order shown on screen. */
export function pageTwoCsv(report: PageTwoReport): string {
  const rows = report.items.map((item) => [
    item.query,
    item.page,
    item.position.toFixed(1),
    item.impressions,
    item.clicks,
    (item.ctr * 100).toFixed(2),
    item.potentialClicks,
  ]);
  return BOM + [HEADER, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** `seo-page-two_<start>_<end>.csv`, or without dates when nothing has synced. */
export function pageTwoFileName(report: PageTwoReport): string {
  return report.window === undefined
    ? 'seo-page-two.csv'
    : `seo-page-two_${report.window.start}_${report.window.end}.csv`;
}
