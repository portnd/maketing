import { describe, expect, it } from 'vitest';
import type { PageTwoReport } from '../api/client';
import { csvCell } from '../csv';
import { pageTwoCsv, pageTwoFileName } from './page-two-csv';

const report: PageTwoReport = {
  window: { start: '2026-11-01', end: '2026-11-28' },
  targetPosition: 5,
  items: [
    {
      query: 'ติดโซล่าเซลล์ "ลำปาง"',
      page: 'https://je.co.th/areas/lampang/',
      clicks: 2,
      impressions: 400,
      ctr: 0.005,
      position: 13.24,
      potentialClicks: 26,
    },
  ],
};

describe('page-two CSV', () => {
  it('starts with a byte-order mark and a Thai header, one CRLF line per term', () => {
    const csv = pageTwoCsv(report);
    expect(csv.startsWith('﻿"คำค้น","หน้าเว็บ"')).toBe(true);
    expect(csv.split('\r\n')).toEqual([
      '﻿"คำค้น","หน้าเว็บ","ตำแหน่งเฉลี่ย","การแสดงผล","คลิก","CTR (%)","คลิกที่อาจได้เพิ่ม"',
      '"ติดโซล่าเซลล์ ""ลำปาง""","https://je.co.th/areas/lampang/","13.2","400","2","0.50","26"',
      '',
    ]);
  });

  it('writes just the header for an empty report', () => {
    expect(pageTwoCsv({ targetPosition: 5, items: [] }).split('\r\n')).toHaveLength(2);
  });

  it.each(['=HYPERLINK("http://evil")', '+1', '-1+1', '@SUM(A1)', '\tx', '\rx'])(
    'never lets %j run as a spreadsheet formula',
    (value) => {
      expect(csvCell(value).startsWith(`"'`)).toBe(true);
    },
  );

  it('leaves ordinary text and numbers as they are', () => {
    expect(csvCell('โซล่าเซลล์')).toBe('"โซล่าเซลล์"');
    expect(csvCell(12)).toBe('"12"');
  });

  it('names the file after the report period', () => {
    expect(pageTwoFileName(report)).toBe('seo-page-two_2026-11-01_2026-11-28.csv');
    expect(pageTwoFileName({ targetPosition: 5, items: [] })).toBe('seo-page-two.csv');
  });
});
