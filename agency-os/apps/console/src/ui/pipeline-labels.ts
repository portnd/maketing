import type { Account, Deal, Outreach, Proposal } from '../server/api/pipeline-client';

/** Thai names for the pipeline's API enums. Unknown values (a newer API) show as they are. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

const STAGE: Readonly<Record<Deal['stage'], string>> = {
  lead: 'ลีด',
  contacted: 'ติดต่อแล้ว',
  proposal_sent: 'ส่งข้อเสนอแล้ว',
  negotiating: 'กำลังเจรจา',
  won: 'ปิดการขายได้',
  lost: 'ไม่สำเร็จ',
};

const LOST_REASON: Readonly<Record<NonNullable<Deal['lostReason']>, string>> = {
  no_budget: 'ไม่มีงบประมาณ',
  timing: 'ยังไม่ถึงเวลา',
  no_response: 'ไม่ตอบกลับ',
  chose_competitor: 'เลือกเจ้าอื่น',
  not_a_fit: 'ไม่ตรงกับความต้องการ',
  other: 'อื่นๆ',
};

const ACCOUNT_STATUS: Readonly<Record<Account['status'], string>> = {
  prospect: 'เป้าหมาย',
  researching: 'กำลังศึกษาข้อมูล',
  engaged: 'กำลังคุย',
  customer: 'ลูกค้า',
  disqualified: 'ไม่เหมาะสม',
};

const SOURCE: Readonly<Record<Account['source'], string>> = {
  referral: 'มีคนแนะนำ',
  inbound: 'ติดต่อเข้ามาเอง',
  event: 'งานอีเวนต์/สัมมนา',
  public_website: 'เว็บไซต์ขององค์กร',
  linkedin_manual: 'LinkedIn (ค้นเองด้วยมือ ไม่ scrape)',
  other: 'อื่นๆ',
};

const SIZE_BAND: Readonly<Record<NonNullable<Account['sizeBand']>, string>> = {
  '1_10': '1–10 คน',
  '11_50': '11–50 คน',
  '51_200': '51–200 คน',
  '201_500': '201–500 คน',
  '501_1000': '501–1,000 คน',
  '1001_5000': '1,001–5,000 คน',
  '5001_plus': 'มากกว่า 5,000 คน',
};

const CHANNEL: Readonly<Record<Outreach['channel'], string>> = {
  email: 'อีเมล',
  linkedin: 'LinkedIn',
  phone_script: 'สคริปต์โทรศัพท์',
};

const REVIEW_STATUS: Readonly<Record<Proposal['status'], string>> = {
  draft: 'ฉบับร่าง',
  pending_approval: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว รอส่ง',
  rejected: 'ไม่อนุมัติ',
  sent: 'ส่งแล้ว',
  accepted: 'ลูกค้าตอบรับ',
  declined: 'ลูกค้าปฏิเสธ',
};

export const stageLabel = (value: string): string => lookup(STAGE, value);
export const lostReasonLabel = (value: string): string => lookup(LOST_REASON, value);
export const accountStatusLabel = (value: string): string => lookup(ACCOUNT_STATUS, value);
export const sourceLabel = (value: string): string => lookup(SOURCE, value);
export const sizeBandLabel = (value: string): string => lookup(SIZE_BAND, value);
export const channelLabel = (value: string): string => lookup(CHANNEL, value);
export const reviewStatusLabel = (value: string): string => lookup(REVIEW_STATUS, value);

/** Badge tone for a review status: waiting is a warning, done is good, refused is bad. */
export function reviewTone(status: string): 'neutral' | 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'pending_approval') return 'warning';
  if (status === 'approved') return 'info';
  if (status === 'sent' || status === 'accepted') return 'success';
  if (status === 'rejected' || status === 'declined') return 'danger';
  return 'neutral';
}

/** The moves a person can make from a stage, mirroring the API's stage machine. */
export const NEXT_STAGES: Readonly<Record<Deal['stage'], readonly Deal['stage'][]>> = {
  lead: ['contacted', 'lost'],
  contacted: ['proposal_sent', 'lead', 'lost'],
  proposal_sent: ['negotiating', 'won', 'lost'],
  negotiating: ['proposal_sent', 'won', 'lost'],
  won: [],
  lost: [],
};
