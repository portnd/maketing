/**
 * Thai names for the launch and brand research APIs' enums (ADR 0044, ADR 0047); unknown values
 * show as-is.
 */
function lookup(table: Readonly<Record<string, string>>, value: string): string {
  return table[value] ?? value;
}

/** Launch stages; research_approved and personas_confirmed are legacy (ADR 0047). */
const STAGE: Readonly<Record<string, string>> = {
  intake: 'รับโจทย์ (Intake)',
  research: 'รองานวิจัยแบรนด์',
  research_approved: 'อนุมัติงานวิจัยแล้ว (ขั้นเดิม)',
  personas_confirmed: 'ลูกค้ายืนยันกลุ่มลูกค้าแล้ว (ขั้นเดิม)',
  strategy: 'วางกลยุทธ์เว็บ',
  design: 'ออกแบบ',
  content: 'เขียนคอนเทนต์',
  build_qa: 'สร้างและตรวจคุณภาพ',
  launch: 'เปิดตัว',
  hypercare: 'ดูแลหลังเปิดตัว',
  live: 'ใช้งานจริง',
};

/** The brand research program's stages (ADR 0047). */
const PROGRAM_STAGE: Readonly<Record<string, string>> = {
  collecting: 'กำลังเก็บข้อมูลวิจัย',
  submitted: 'ส่งขออนุมัติแล้ว รอตัดสิน',
  approved: 'อนุมัติแล้ว',
};

/** Launch gates of ADR 0044, still named in stage history. */
const GATE: Readonly<Record<string, string>> = {
  research_approved: 'อนุมัติงานวิจัย',
  personas_confirmed: 'ลูกค้ายืนยันกลุ่มลูกค้า',
};

const ACTION: Readonly<Record<string, string>> = {
  created: 'สร้างโปรเจกต์',
  intake_approved: 'อนุมัติโจทย์',
  gate_submitted: 'ส่งขออนุมัติ',
  gate_approved: 'อนุมัติ',
  gate_rejected: 'ไม่อนุมัติ',
  strategy_started: 'เริ่มวางกลยุทธ์',
  reopened: 'ย้อนขั้น',
};

const CHECK: Readonly<Record<string, string>> = {
  scope_complete: 'มีขอบเขตงานวิจัยครบ',
  evidence_volume: 'หลักฐานพอ (≥ 30 ชิ้น จาก ≥ 4 ประเภทแหล่ง)',
  findings_supported: 'ข้อค้นพบที่ใช้มีหลักฐานรองรับทุกข้อ',
  personas_per_audience: 'ทุกกลุ่มเป้าหมายมีกลุ่มลูกค้าที่ยืนยันแล้ว',
  keyword_universe: 'คีย์เวิร์ด ≥ 150 คำ พร้อม intent',
  competitor_gaps: 'คู่แข่ง ≥ 5 รายในตาราง gap',
  opportunities_ranked: 'หัวข้อคอนเทนต์ ≥ 20 หัวข้อที่มีคะแนน',
  opportunities_cited: 'ทุกหัวข้ออ้างหลักฐานและคีย์เวิร์ด',
  geo_baseline: 'GEO baseline ≥ 20 คำถามจาก ≥ 2 ผู้ช่วย AI',
  performance_baseline: 'วัดความเร็วเว็บเดิมแล้ว (หรือยกเว้นพร้อมเหตุผล)',
  no_health_segmentation: 'ไม่แบ่งกลุ่มตามภาวะสุขภาพ',
  no_personal_data: 'ไม่มีข้อมูลส่วนบุคคล',
};

const INTENT: Readonly<Record<string, string>> = {
  informational: 'หาข้อมูล',
  commercial: 'เปรียบเทียบ',
  transactional: 'ซื้อ/จอง',
  navigational: 'ชื่อแบรนด์',
  local: 'ท้องถิ่น',
};

const KEYWORD_SOURCE: Readonly<Record<string, string>> = {
  search_console: 'Search Console',
  keyword_planner: 'Keyword Planner',
  chat_recorded: 'Claude บันทึก (มีหลักฐาน)',
};

const COVERAGE: Readonly<Record<string, string>> = {
  absent: 'ยังไม่มีคีย์เวิร์ด',
  unranked: 'ยังไม่ติดอันดับ',
  beyond: 'เกินหน้า 2',
  page_two: 'หน้า 2',
  top_10: 'หน้าแรก',
};

const ASSISTANT: Readonly<Record<string, string>> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  perplexity: 'Perplexity',
  google_ai_overviews: 'Google AI Overviews',
  copilot: 'Copilot',
  claude: 'Claude',
};

const EXCLUSION: Readonly<Record<string, string>> = {
  health_condition: 'อ้างภาวะสุขภาพ',
  forbidden_claim: 'ต้องใช้คำกล่าวอ้างต้องห้าม',
  off_brand: 'ไม่ตรงแบรนด์',
};

const REOPEN: Readonly<Record<string, string>> = {
  brief_changed: 'โจทย์เปลี่ยน',
  new_evidence: 'มีหลักฐานใหม่',
  quality_issue: 'คุณภาพไม่พอ',
  persona_changed: 'กลุ่มลูกค้าเปลี่ยน',
  client_request: 'ลูกค้าขอ',
};

const COLLECTOR: Readonly<Record<string, string>> = {
  keyword_planner: 'Google Ads Keyword Planner',
  youtube: 'YouTube Data API',
  pagespeed: 'PageSpeed Insights / CrUX',
};

const COLLECTOR_STATE: Readonly<Record<string, string>> = {
  ready: 'พร้อมใช้',
  not_configured: 'ยังไม่ได้ตั้งค่า (ปิดไว้อย่างปลอดภัย)',
};

const FORMAT: Readonly<Record<string, string>> = {
  article: 'บทความ',
  service_page: 'หน้าบริการ',
  faq: 'FAQ',
  landing_page: 'แลนดิ้งเพจ',
  video: 'วิดีโอ',
  social_post: 'โพสต์โซเชียล',
};

const RUN_STATUS: Readonly<Record<string, string>> = {
  requested: 'กำลังวัด',
  succeeded: 'วัดแล้ว',
  failed: 'วัดไม่สำเร็จ',
};

const STRATEGY: Readonly<Record<string, string>> = { mobile: 'มือถือ', desktop: 'เดสก์ท็อป' };

const CONVERSION: Readonly<Record<string, string>> = {
  line_add: 'เพิ่มเพื่อน LINE',
  booking_request: 'ขอจอง',
  b2b_quote: 'ขอใบเสนอราคา',
};

export const stageLabel = (value: string): string => lookup(STAGE, value);
export const gateLabel = (value: string): string => lookup(GATE, value);
export const programStageLabel = (value: string): string => lookup(PROGRAM_STAGE, value);
export const stageActionLabel = (value: string): string => lookup(ACTION, value);
export const checkLabel = (value: string): string => lookup(CHECK, value);
export const intentLabel = (value: string): string => lookup(INTENT, value);
export const keywordSourceLabel = (value: string): string => lookup(KEYWORD_SOURCE, value);
export const coverageLabel = (value: string): string => lookup(COVERAGE, value);
export const assistantLabel = (value: string): string => lookup(ASSISTANT, value);
export const exclusionLabel = (value: string): string => lookup(EXCLUSION, value);
export const reopenReasonLabel = (value: string): string => lookup(REOPEN, value);
export const collectorLabel = (value: string): string => lookup(COLLECTOR, value);
export const collectorStateLabel = (value: string): string => lookup(COLLECTOR_STATE, value);
export const formatLabel = (value: string): string => lookup(FORMAT, value);
export const runStatusLabel = (value: string): string => lookup(RUN_STATUS, value);
export const strategyLabel = (value: string): string => lookup(STRATEGY, value);
export const conversionLabel = (value: string): string => lookup(CONVERSION, value);

/** How a volume read from an approved Keyword Planner export is marked (ADR 0045). */
export const PLANNER_EXPORT_MARK = 'Planner (export)';

/** The part of a keyword's `plannerExport` that its marking shows. */
export interface PlannerExportMark {
  readonly shown: string;
  readonly label: string;
  readonly exportedOn: string;
}

/**
 * "Planner (export): 1K – 10K · <label> · ส่งออกเมื่อ <day>": the text exactly as Planner showed
 * it, the export's label and its export day. `day` formats the date (ISO as-is by default, for
 * files).
 */
export function plannerExportNote(
  mark: PlannerExportMark,
  day: (date: string) => string = (date) => date,
): string {
  return `${PLANNER_EXPORT_MARK}: ${mark.shown} · ${mark.label} · ส่งออกเมื่อ ${day(mark.exportedOn)}`;
}

/** The reopen reasons, in the order the form offers them. */
export const REOPEN_REASONS = Object.keys(REOPEN);

/** Core Web Vitals thresholds (web.dev): good up to the first, poor beyond the second. */
export const VITALS = {
  lcpMs: [2_500, 4_000],
  inpMs: [200, 500],
  cls: [0.1, 0.25],
} as const;

export type VitalRating = 'good' | 'needs_improvement' | 'poor';

export function rateVital(vital: keyof typeof VITALS, value: number): VitalRating {
  const [good, poor] = VITALS[vital];
  return value <= good ? 'good' : value <= poor ? 'needs_improvement' : 'poor';
}

export const VITAL_TEXT: Readonly<Record<VitalRating, string>> = {
  good: 'ดี',
  needs_improvement: 'ควรปรับ',
  poor: 'แย่',
};
