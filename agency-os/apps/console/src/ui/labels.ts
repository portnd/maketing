import type {
  Anomaly,
  Approval,
  BookingStatus,
  CancellationReason,
  DataConnection,
  BrandDocument,
  BusinessModel,
  ClaimPack,
  DocumentKind,
  ErasureReason,
  Membership,
  Metric,
  ProfileExtraction,
  ProfileSummary,
  ReadinessRequirement,
} from '../server/api/client';

/** Thai names for API enums. Unknown values (a newer API) show as-is rather than break a page. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

const DOCUMENT_KIND: Readonly<Record<DocumentKind, string>> = {
  service_doc: 'เอกสารบริการ',
  website: 'เนื้อหาเว็บไซต์',
  faq: 'คำถามที่พบบ่อย',
  testimonial: 'รีวิวจากลูกค้า',
  policy: 'นโยบาย',
  note: 'บันทึก',
};

const DOCUMENT_STATUS: Readonly<Record<BrandDocument['status'], string>> = {
  pending: 'กำลังเตรียมให้ค้นหา',
  embedded: 'พร้อมค้นหา',
  failed: 'เตรียมไม่สำเร็จ',
};

const ERASURE_REASON: Readonly<Record<ErasureReason, string>> = {
  client_request: 'ลูกค้าขอให้ลบ',
  data_subject_request: 'เจ้าของข้อมูลขอให้ลบ (PDPA)',
  retention_expired: 'ครบระยะเวลาเก็บรักษา',
  ingested_in_error: 'นำเข้าผิดพลาด',
};

const PROFILE_STATUS: Readonly<Record<ProfileSummary['status'], string>> = {
  draft: 'ฉบับร่าง',
  approved: 'อนุมัติแล้ว (ใช้งานอยู่)',
  superseded: 'ถูกแทนที่แล้ว',
};

const EXTRACTION_STATUS: Readonly<Record<ProfileExtraction['status'], string>> = {
  pending: 'AI กำลังร่าง',
  succeeded: 'ร่างเสร็จแล้ว',
  failed: 'ร่างไม่สำเร็จ',
};

const APPROVAL_STATUS: Readonly<Record<Approval['status'], string>> = {
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  expired: 'หมดเวลา',
  cancelled: 'ยกเลิกแล้ว',
};

const ROLE: Readonly<Record<Membership['role'], string>> = {
  agency_owner: 'เจ้าของเอเจนซี่',
  strategist: 'นักวางกลยุทธ์',
  creative: 'ครีเอทีฟ',
  engineer: 'วิศวกร',
  performance: 'ฝ่าย performance',
  ops: 'ฝ่ายปฏิบัติการ',
  client_admin: 'ผู้ดูแลฝั่งลูกค้า',
  client_approver: 'ผู้อนุมัติฝั่งลูกค้า',
  client_viewer: 'ผู้ดูฝั่งลูกค้า',
};

const PROVIDER: Readonly<Record<DataConnection['provider'], string>> = {
  search_console: 'Google Search Console',
  ga4: 'Google Analytics 4',
  meta_ads: 'Meta Ads',
};

const CONNECTION_STATUS: Readonly<Record<DataConnection['status'], string>> = {
  active: 'ดึงข้อมูลอยู่',
  paused: 'หยุดไว้',
  needs_attention: 'ต้องแก้สิทธิ์การเข้าถึง',
  revoked: 'ถูกถอนสิทธิ์',
};

const ENGINE: Readonly<Record<ReadinessRequirement['engine'], string>> = {
  brand_brain: 'Brand Brain',
  research: 'วิจัยแบรนด์',
  content: 'คอนเทนต์',
  pipeline: 'Pipeline (lead และใบเสนอราคา)',
  web: 'เว็บไซต์',
  reporting: 'รายงานผล',
  media: 'โฆษณา',
  conversation: 'แชต LINE',
  local_search: 'Google Business Profile',
  booking: 'ระบบจอง',
  compliance: 'กฎหมายและคำกล่าวอ้าง',
};

/** How a brand sells (ADR 0049). */
const BUSINESS_MODEL: Readonly<Record<BusinessModel, string>> = {
  service_booking: 'บริการแบบจองคิว',
  quote_project: 'งานโปรเจกต์ที่ต้องสำรวจและเสนอราคา',
  b2b_sales: 'ขายให้องค์กร (B2B)',
  ecommerce: 'ขายสินค้าออนไลน์',
  local_retail: 'ร้านค้าในพื้นที่',
  lead_gen: 'หา lead ให้ทีมขาย',
};

/** Regulated claim families a brand's copy can touch (ADR 0049). */
const CLAIM_PACK: Readonly<Record<ClaimPack, string>> = {
  health_wellness: 'สุขภาพและเวลเนส (ห้ามอ้างผลทางการแพทย์)',
  financial_return: 'ความคุ้มค่าทางการเงิน (ความประหยัดและการคืนทุนเป็นค่าประมาณเท่านั้น)',
  regulated_finance: 'การเงินที่มีกฎหมายกำกับ (ห้ามการันตีผลตอบแทน)',
};

const LEVEL: Readonly<Record<ReadinessRequirement['level'], string>> = {
  blocker: 'จำเป็น',
  important: 'สำคัญ',
  nice_to_have: 'มีก็ดี',
};

const REQUIREMENT_STATUS: Readonly<Record<ReadinessRequirement['status'], string>> = {
  missing: 'ยังไม่มี',
  requested: 'ขอแล้ว รอได้รับ',
  provided: 'ได้รับแล้ว รอตรวจ',
  verified: 'ตรวจแล้ว',
  not_applicable: 'ไม่เกี่ยวกับแบรนด์นี้',
};

const OWNER: Readonly<Record<ReadinessRequirement['owner'], string>> = {
  agency: 'เอเจนซี่',
  client: 'ลูกค้า',
};

const METRIC: Readonly<Record<Metric, string>> = {
  search_clicks: 'คลิกจาก Google Search',
  search_impressions: 'การแสดงผลบน Google Search',
  sessions: 'เซสชันบนเว็บไซต์',
  key_events: 'Key events (คอนเวอร์ชัน)',
  revenue: 'รายได้ (GA4)',
  meta_spend: 'ค่าโฆษณา Meta',
  meta_leads: 'ลีดจาก Meta',
  meta_purchases: 'การซื้อจาก Meta',
};

const SEVERITY: Readonly<Record<Anomaly['severity'], string>> = {
  info: 'ควรรู้',
  warning: 'ควรตรวจ',
  critical: 'ด่วน',
};

const ANOMALY_STATUS: Readonly<Record<Anomaly['status'], string>> = {
  open: 'ยังไม่รับทราบ',
  acknowledged: 'รับทราบแล้ว',
};

const DIRECTION: Readonly<Record<Anomaly['direction'], string>> = {
  up: 'สูงกว่าปกติ',
  down: 'ต่ำกว่าปกติ',
};

const ACTOR: Readonly<Record<'user' | 'agent' | 'system', string>> = {
  user: 'ผู้ใช้',
  agent: 'AI',
  system: 'ระบบ',
};

export const documentKindLabel = (value: string): string => lookup(DOCUMENT_KIND, value);
export const documentStatusLabel = (value: string): string => lookup(DOCUMENT_STATUS, value);
export const erasureReasonLabel = (value: string): string => lookup(ERASURE_REASON, value);
export const profileStatusLabel = (value: string): string => lookup(PROFILE_STATUS, value);
export const extractionStatusLabel = (value: string): string => lookup(EXTRACTION_STATUS, value);
export const approvalStatusLabel = (value: string): string => lookup(APPROVAL_STATUS, value);
export const roleLabel = (value: string): string => lookup(ROLE, value);
export const actorLabel = (value: string): string => lookup(ACTOR, value);
export const providerLabel = (value: string): string => lookup(PROVIDER, value);
export const connectionStatusLabel = (value: string): string => lookup(CONNECTION_STATUS, value);
export const engineLabel = (value: string): string => lookup(ENGINE, value);
export const levelLabel = (value: string): string => lookup(LEVEL, value);
/** A brand without a business model runs on the legacy (wellness booking) playbook. */
export const businessModelLabel = (value: string | null): string =>
  value === null ? 'ยังไม่ได้ระบุ (ใช้ค่าเดิมแบบบริการเวลเนส)' : lookup(BUSINESS_MODEL, value);
export const claimPackLabel = (value: string): string => lookup(CLAIM_PACK, value);
export const requirementStatusLabel = (value: string): string => lookup(REQUIREMENT_STATUS, value);
export const ownerLabel = (value: string): string => lookup(OWNER, value);
export const metricLabel = (value: string): string => lookup(METRIC, value);
export const severityLabel = (value: string): string => lookup(SEVERITY, value);
export const anomalyStatusLabel = (value: string): string => lookup(ANOMALY_STATUS, value);
export const directionLabel = (value: string): string => lookup(DIRECTION, value);

const BOOKING_STATUS: Readonly<Record<BookingStatus, string>> = {
  requested: 'รอยืนยัน',
  confirmed: 'ยืนยันแล้ว',
  completed: 'ให้บริการแล้ว',
  cancelled: 'ยกเลิกแล้ว',
  no_show: 'ลูกค้าไม่มา',
};

const CANCELLATION_REASON: Readonly<Record<CancellationReason, string>> = {
  customer_request: 'ลูกค้าขอยกเลิก',
  customer_unreachable: 'ติดต่อลูกค้าไม่ได้',
  provider_unavailable: 'ผู้ให้บริการไม่สะดวก',
  emergency: 'เหตุฉุกเฉิน',
  duplicate: 'จองซ้ำ',
  other: 'อื่นๆ',
};

const AUDIENCE: Readonly<Record<'b2c' | 'b2b', string>> = {
  b2c: 'ลูกค้าทั่วไป (B2C)',
  b2b: 'องค์กร (B2B)',
};

const CHANNEL: Readonly<Record<'console' | 'chat' | 'line' | 'web', string>> = {
  console: 'Ops Console',
  chat: 'AI แชต',
  line: 'LINE',
  web: 'เว็บไซต์',
};

const WEEKDAY: Readonly<Record<string, string>> = {
  '1': 'จันทร์',
  '2': 'อังคาร',
  '3': 'พุธ',
  '4': 'พฤหัสบดี',
  '5': 'ศุกร์',
  '6': 'เสาร์',
  '7': 'อาทิตย์',
};

export const bookingStatusLabel = (value: string): string => lookup(BOOKING_STATUS, value);
export const cancellationReasonLabel = (value: string): string =>
  lookup(CANCELLATION_REASON, value);
export const audienceLabel = (value: string): string => lookup(AUDIENCE, value);
export const channelLabel = (value: string): string => lookup(CHANNEL, value);
/** ISO weekday (1 = Monday) as its Thai name. */
export const weekdayLabel = (weekday: number): string => lookup(WEEKDAY, String(weekday));
