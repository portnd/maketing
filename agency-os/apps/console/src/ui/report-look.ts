import type { Metric, MetricSummary } from '../server/api/client';

/**
 * The weekly report in the shop owner's words (ADR 0057): what each figure counts, said plainly,
 * and which way is good news. The figures themselves stay the API's own: nothing here adds them up.
 */

export const CLIENT_METRIC: Readonly<
  Record<Metric, { readonly label: string; readonly about: string }>
> = {
  search_clicks: { label: 'คนกดเข้าเว็บจาก Google', about: 'ครั้งที่คนค้นหาแล้วกดเข้าเว็บร้าน' },
  search_impressions: { label: 'ร้านขึ้นบน Google', about: 'ครั้งที่เว็บร้านขึ้นในผลค้นหา' },
  sessions: { label: 'คนเข้าเว็บ', about: 'ครั้งที่มีคนเปิดเว็บร้าน จากทุกช่องทาง' },
  key_events: { label: 'เป้าหมายบนเว็บ', about: 'ครั้งที่คนทำสิ่งที่ตั้งเป้าไว้ใน GA4' },
  revenue: { label: 'ยอดขายผ่านเว็บ', about: 'ยอดที่ GA4 บันทึกได้' },
  meta_spend: { label: 'ค่าโฆษณา Facebook / Instagram', about: 'เงินที่ใช้ไปในสัปดาห์นี้' },
  meta_leads: { label: 'คนติดต่อจากโฆษณา', about: 'ลีดที่ Meta บันทึกได้' },
  meta_purchases: { label: 'การซื้อจากโฆษณา', about: 'การซื้อที่ Meta บันทึกได้' },
};

/** More is good news for every figure but money spent, which is neither good nor bad by itself. */
export function upIsGood(metric: Metric): boolean | undefined {
  return metric === 'meta_spend' ? undefined : true;
}

/** A figure that is zero this week, last week and on average says nothing: it stays off the page. */
export function worthShowing(
  row: Pick<MetricSummary, 'thisWeek' | 'lastWeek' | 'fourWeekAverage'>,
): boolean {
  return row.thisWeek !== 0 || row.lastWeek !== 0 || row.fourWeekAverage !== 0;
}

/** How a change reads: its arrow, its word and whether it is good news. */
export function changeLook(
  pct: number | undefined,
  good: boolean | undefined,
): {
  readonly way: 'up' | 'down' | 'flat';
  readonly word: string;
  readonly tone: 'ok' | 'bad' | 'plain';
} {
  if (pct === undefined) return { way: 'flat', word: 'ยังไม่มีสัปดาห์ก่อนให้เทียบ', tone: 'plain' };
  if (pct === 0) return { way: 'flat', word: 'เท่าเดิม', tone: 'plain' };
  const way = pct > 0 ? 'up' : 'down';
  const tone = good === undefined ? 'plain' : pct > 0 === good ? 'ok' : 'bad';
  return { way, word: pct > 0 ? 'เพิ่มขึ้น' : 'ลดลง', tone };
}

/** GA4's default channel groups, in Thai; a channel it names otherwise keeps its own name. */
const CHANNEL: Readonly<Record<string, string>> = {
  'Organic Social': 'โซเชียล (ไม่ใช่โฆษณา)',
  'Paid Social': 'โฆษณาบนโซเชียล',
  'Organic Search': 'ค้นหาบน Google (ไม่ใช่โฆษณา)',
  'Paid Search': 'โฆษณาบน Google',
  Direct: 'เข้าเว็บตรง',
  Referral: 'ลิงก์จากเว็บอื่น',
  'Organic Maps': 'Google Maps',
  'Organic Video': 'วิดีโอ (ไม่ใช่โฆษณา)',
  'Paid Video': 'โฆษณาวิดีโอ',
  Display: 'โฆษณาแบนเนอร์',
  Email: 'อีเมล',
  SMS: 'SMS',
  Unassigned: 'ไม่ทราบที่มา',
};

export function channelName(channel: string): string {
  return CHANNEL[channel] ?? channel;
}

/** A bar's length out of 100 against the longest one; a real value never shows as nothing. */
export function barLength(value: number, longest: number): number {
  if (longest <= 0 || value <= 0) return 0;
  return Math.max(2, Math.round((value / longest) * 100));
}

/** Three or four tiles a row on a wide screen, whichever leaves the last row least empty. */
export function tileColumns(count: number): 3 | 4 {
  const gap = (columns: number): number => (columns - (count % columns)) % columns;
  return gap(4) < gap(3) ? 4 : 3;
}
