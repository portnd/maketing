import type {
  AbTest,
  FatigueFlag,
  Lesson,
  SourceType,
  TrendState,
  TrendStatus,
} from '../server/api/growth-client';

/** Thai names for the Growth Content Loop's API enums; unknown values show as-is. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

const SOURCE: Readonly<Record<SourceType, string>> = {
  search_console_rising: 'คำค้นที่กำลังขึ้น (Search Console)',
  youtube: 'YouTube',
  tiktok_public_page: 'TikTok (หน้าสาธารณะ)',
  meta_ad_library: 'Meta Ad Library',
  news: 'ข่าว',
  pantip: 'Pantip',
  google_trends_page: 'Google Trends',
  competitor_site: 'เว็บคู่แข่ง',
  other: 'อื่น ๆ',
};

const STATE: Readonly<Record<TrendState, string>> = {
  rising: 'กำลังขึ้น',
  peak: 'จุดสูงสุด',
  declining: 'กำลังลง',
  faded: 'หมดกระแส',
};

const STATUS: Readonly<Record<TrendStatus, string>> = {
  new: 'ใหม่',
  used: 'ใช้แล้ว',
  dismissed: 'ไม่ใช้',
};

const LESSON_STATUS: Readonly<Record<Lesson['status'], string>> = {
  proposed: 'รออนุมัติ',
  approved: 'ใช้อยู่',
  rejected: 'ไม่อนุมัติ',
  stale: 'ล้าสมัย',
  retired: 'เลิกใช้แล้ว',
};

const STALE_REASON: Readonly<Record<NonNullable<Lesson['staleReason']>, string>> = {
  effect_gone: 'ผลที่เคยเห็นไม่เกิดแล้วในข้อมูลล่าสุด',
  no_recent_evidence: 'ไม่มีข้อมูลใหม่พอจะยืนยันมานานเกินกำหนด',
};

const AREA: Readonly<Record<Lesson['area'], string>> = {
  hook: 'ฮุก',
  format: 'รูปแบบ',
  channel: 'ช่องทาง',
  timing: 'เวลาโพสต์',
  cta: 'คำชวนให้ทำ (CTA)',
  topic: 'หัวข้อ',
  structure: 'โครงเรื่อง',
  visual: 'ภาพและวิดีโอ',
};

const METRIC: Readonly<Record<Lesson['metric'], string>> = {
  leads_per_item: 'ลีดต่อชิ้น',
  first_pass_rate: 'อัตราผ่านตรวจรอบแรก',
};

const DIMENSION: Readonly<Record<FatigueFlag['dimension'] | 'channel', string>> = {
  hookType: 'ประเภทฮุก',
  format: 'รูปแบบ',
  topic: 'หัวข้อ',
  channel: 'ช่องทาง',
};

const AB_STATUS: Readonly<Record<AbTest['status'], string>> = {
  winner: 'มีผู้ชนะ',
  inconclusive: 'ยังตัดสินไม่ได้',
  insufficient: 'ข้อมูลยังไม่พอ',
};

const AB_REASON: Readonly<Record<string, string>> = {
  single_variant: 'มีเวอร์ชันเดียว',
  window_not_started: 'ยังไม่ครบหนึ่งวันหลังเวอร์ชันสุดท้ายเผยแพร่',
  too_few_sessions: 'แต่ละเวอร์ชันต้องมีอย่างน้อย 100 เซสชัน',
  too_few_leads: 'ทั้งกลุ่มต้องมีลีดอย่างน้อย 10',
  lift_too_small: 'ต่างกันไม่ถึง 20%',
  not_significant: 'ยังไม่มีนัยสำคัญทางสถิติ (95%)',
  clear_winner: 'ชนะชัดเจน',
};

export const sourceTypeLabel = (value: string): string => lookup(SOURCE, value);
export const trendStateLabel = (value: string): string => lookup(STATE, value);
export const trendStatusLabel = (value: string): string => lookup(STATUS, value);
export const lessonStatusLabel = (value: string): string => lookup(LESSON_STATUS, value);
export const staleReasonLabel = (value: string): string => lookup(STALE_REASON, value);
export const lessonAreaLabel = (value: string): string => lookup(AREA, value);
export const lessonMetricLabel = (value: string): string => lookup(METRIC, value);
export const dimensionLabel = (value: string): string => lookup(DIMENSION, value);
export const abStatusLabel = (value: string): string => lookup(AB_STATUS, value);
export const abReasonLabel = (value: string): string => AB_REASON[value] ?? value;

/** Badge tone per trend state: what is rising stands out, what faded is muted. */
export const STATE_TONE: Readonly<
  Record<TrendState, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  rising: 'success',
  peak: 'info',
  declining: 'warning',
  faded: 'neutral',
};

export const LESSON_TONE: Readonly<
  Record<Lesson['status'], 'neutral' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  proposed: 'warning',
  approved: 'success',
  rejected: 'neutral',
  stale: 'danger',
  retired: 'neutral',
};
