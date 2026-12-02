/**
 * CSV files for clients to open in Excel or Google Sheets (RFC 4180 quoting, CRLF line ends).
 */

/** Excel opens UTF-8 CSV as Thai only with a byte-order mark. */
const BOM = '﻿';

/**
 * First characters that make a spreadsheet run a cell as a formula (CSV injection, OWASP). Text
 * from outside (search terms typed by strangers, campaign names typed by the client team) can
 * start with them, so such a cell gets a leading apostrophe and is shown as text.
 */
const FORMULA_STARTS: readonly string[] = ['=', '+', '-', '@', '\t', '\r'];

/**
 * One quoted cell. Numbers are written as numbers: the console computes them, so a negative
 * change stays a number a spreadsheet can sum. A number that is not finite is left blank.
 */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return Number.isFinite(value) ? `"${String(value)}"` : '""';
  const safe = FORMULA_STARTS.includes(value.charAt(0)) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Response headers for a CSV download: never cached (it is one user's data), never sniffed as
 * anything else. The file name keeps letters, digits, dot, dash and underscore only, so it cannot
 * break out of the header.
 */
export function csvDownloadHeaders(fileName: string): Record<string, string> {
  const safe = fileName.replaceAll(/[^A-Za-z0-9._-]/g, '');
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safe === '' ? 'report.csv' : safe}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

/** A whole file: byte-order mark, header, one CRLF-terminated line per row. */
export function csvDocument(
  header: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  return BOM + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
