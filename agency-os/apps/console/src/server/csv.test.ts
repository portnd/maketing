import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { csvCell, csvDocument, csvDownloadHeaders } from './csv';

const FORMULA_STARTS = ['=', '+', '-', '@', '\t', '\r'];

describe('csvCell', () => {
  it.each(['=HYPERLINK("http://evil")', '+1', '-1+1', '@SUM(A1)', '\tx', '\rx', '=1+1'])(
    'never lets %j run as a spreadsheet formula',
    (value) => {
      expect(csvCell(value).startsWith(`"'`)).toBe(true);
    },
  );

  it('quotes and doubles embedded quotes, keeping commas and line breaks inside the cell', () => {
    expect(csvCell('ราคา "พิเศษ", 1\n2')).toBe('"ราคา ""พิเศษ"", 1\n2"');
  });

  it('leaves ordinary Thai text as it is', () => {
    expect(csvCell('โซล่าเซลล์')).toBe('"โซล่าเซลล์"');
    expect(csvCell('')).toBe('""');
  });

  it('writes numbers as numbers, negative ones included, and blanks a non-finite one', () => {
    expect(csvCell(12)).toBe('"12"');
    expect(csvCell(-12.5)).toBe('"-12.5"');
    expect(csvCell(Number.NaN)).toBe('""');
    expect(csvCell(Number.POSITIVE_INFINITY)).toBe('""');
  });

  it('never starts a text cell with a formula character (property)', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(FORMULA_STARTS).not.toContain(csvCell(text).charAt(1));
      }),
    );
  });
});

describe('csvDownloadHeaders', () => {
  it('sends an uncached UTF-8 CSV attachment under its name', () => {
    expect(csvDownloadHeaders('weekly-summary_2026-11-23_2026-11-29.csv')).toEqual({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="weekly-summary_2026-11-23_2026-11-29.csv"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('drops anything that could break out of the header', () => {
    expect(csvDownloadHeaders('a"\r\nSet-Cookie: x=1;.csv')['Content-Disposition']).toBe(
      'attachment; filename="aSet-Cookiex1.csv"',
    );
    expect(csvDownloadHeaders('รายงาน')['Content-Disposition']).toBe(
      'attachment; filename="report.csv"',
    );
  });
});

describe('csvDocument', () => {
  it('starts with a byte-order mark and ends every line with CRLF', () => {
    const csv = csvDocument(['วันที่', 'คลิก'], [['2026-11-30', 3]]);
    expect(csv).toBe('﻿"วันที่","คลิก"\r\n"2026-11-30","3"\r\n');
  });

  it('writes just the header when there are no rows', () => {
    expect(csvDocument(['ก'], [])).toBe('﻿"ก"\r\n');
  });
});
