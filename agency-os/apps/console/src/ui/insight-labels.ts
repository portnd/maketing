import type {
  EvidenceSourceType,
  FindingKind,
  Persona,
  PersonaStatus,
  PlannerExportStatus,
} from '../server/api/insight-client';

/** Thai names for the insight API's enums (ADR 0035); unknown values show as-is. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

const SOURCE: Readonly<Record<EvidenceSourceType, string>> = {
  search_console: 'Search Console ของแบรนด์',
  ga4: 'GA4 ของแบรนด์',
  meta_ads: 'Meta Ads ของแบรนด์',
  booking: 'ข้อมูลการจอง',
  b2b_icp: 'ICP ฝั่งองค์กร',
  brand_conversations: 'แชตและคำถามของลูกค้า',
  brand_reviews: 'รีวิวของแบรนด์',
  client_interview: 'สัมภาษณ์ลูกค้า/ทีม',
  keyword_planner: 'Keyword Planner',
  google_trends: 'Google Trends',
  serp: 'ผลค้นหา Google',
  competitor_site: 'เว็บคู่แข่ง',
  pagespeed: 'PageSpeed / CrUX',
  google_places: 'Google Places',
  youtube: 'YouTube',
  tiktok_creative_center: 'TikTok Creative Center',
  instagram_public: 'Instagram (สาธารณะ)',
  facebook_public: 'Facebook (สาธารณะ)',
  meta_ad_library: 'Meta Ad Library',
  pantip: 'Pantip',
  public_community: 'ชุมชน/บล็อกสาธารณะ',
  ai_search: 'AI search',
};

const METHOD: Readonly<Record<string, string>> = {
  first_party: 'ข้อมูลของแบรนด์',
  manual: 'บันทึกโดยทีม',
  api: 'API ทางการ',
  chat_web: 'อ่านหน้าสาธารณะทีละหน้า',
};

const KIND: Readonly<Record<FindingKind, string>> = {
  pain_point: 'ปัญหา',
  desire: 'สิ่งที่อยากได้',
  objection: 'ข้อกังวล',
  language: 'คำที่ใช้จริง',
  channel: 'ช่องทาง',
  trigger: 'จังหวะตัดสินใจ',
};

const STATUS: Readonly<Record<PersonaStatus, string>> = {
  draft: 'ร่าง',
  pending_confirmation: 'รอยืนยัน',
  confirmed: 'ยืนยันแล้ว',
  rejected: 'ไม่ยืนยัน',
  stale: 'ข้อมูลเก่า ต้องยืนยันใหม่',
  retired: 'เลิกใช้แล้ว',
};

const GOAL: Readonly<Record<Persona['leadGoal'], string>> = {
  line_add: 'เพิ่มเพื่อน LINE',
  booking_request: 'ขอจอง',
  b2b_quote: 'ขอใบเสนอราคา',
};

export const PERSONA_TONE: Readonly<
  Record<PersonaStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  draft: 'neutral',
  pending_confirmation: 'info',
  confirmed: 'success',
  rejected: 'danger',
  stale: 'warning',
  retired: 'neutral',
};

const PLANNER_EXPORT_STATUS: Readonly<Record<PlannerExportStatus, string>> = {
  pending_approval: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
};

export const PLANNER_EXPORT_TONE: Readonly<
  Record<PlannerExportStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  pending_approval: 'info',
  approved: 'success',
  rejected: 'danger',
};

export const evidenceSourceLabel = (value: string): string => lookup(SOURCE, value);
export const evidenceMethodLabel = (value: string): string => lookup(METHOD, value);
export const findingKindLabel = (value: string): string => lookup(KIND, value);
export const personaStatusLabel = (value: string): string => lookup(STATUS, value);
export const leadGoalLabel = (value: string): string => lookup(GOAL, value);
export const audienceLabel = (value: string): string =>
  value === 'b2b' ? 'องค์กร (B2B)' : value === 'b2c' ? 'บุคคล (B2C)' : value;
export const plannerExportStatusLabel = (value: string): string =>
  lookup(PLANNER_EXPORT_STATUS, value);
