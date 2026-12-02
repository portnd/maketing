import type { BudgetProposalStatus, KillSwitchState } from '../server/api/media-client';
import type { KillSwitchReason } from '../server/actions/media-inputs';

/** Thai names for Media Engine L1's API enums (ADR 0042); unknown values show as-is. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const PROPOSAL_STATUS: Readonly<Record<BudgetProposalStatus, string>> = {
  draft: 'ฉบับร่าง',
  pending_approval: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว รอปรับใน Ads Manager',
  rejected: 'ไม่อนุมัติ',
  applied_manually: 'ปรับใน Ads Manager แล้ว',
  expired: 'หมดอายุ',
};

export const PROPOSAL_TONE: Readonly<Record<string, Tone>> = {
  draft: 'neutral',
  pending_approval: 'warning',
  approved: 'info',
  rejected: 'danger',
  applied_manually: 'success',
  expired: 'neutral',
};

const KILL_SWITCH_STATE: Readonly<Record<KillSwitchState, string>> = {
  active: 'เปิดรับข้อเสนองบ',
  stopped: 'หยุดโฆษณาแล้ว',
};

const KILL_SWITCH_REASON: Readonly<Record<KillSwitchReason, string>> = {
  overspend: 'ใช้งบเกิน',
  performance_drop: 'ผลลัพธ์ตกลงมาก',
  tracking_broken: 'การวัดผลเสีย',
  brand_safety: 'ความปลอดภัยของแบรนด์',
  policy_or_compliance: 'นโยบายหรือข้อกฎหมาย',
  billing_issue: 'ปัญหาการชำระเงิน',
  client_request: 'ลูกค้าขอ',
  other: 'เหตุผลอื่น',
  issue_resolved: 'แก้ปัญหาแล้ว',
};

const VIOLATION: Readonly<Record<string, string>> = {
  kill_switch_stopped: 'สวิตช์หยุดโฆษณาเปิดอยู่',
  guardrails_not_configured: 'ยังไม่ได้ตั้งขอบเขตการใช้งบ',
  performance_incomplete: 'ข้อมูลผลลัพธ์ยังไม่ครบ',
  too_many_campaigns: 'แคมเปญมากเกินไปในข้อเสนอเดียว',
  campaign_not_allowed: 'แคมเปญไม่อยู่ในรายการที่อนุญาต',
  campaign_not_in_view: 'ไม่พบแคมเปญในข้อมูลช่วงนี้',
  campaign_currency_ambiguous: 'แคมเปญมีหลายสกุลเงิน',
  max_change_exceeded: 'ปรับเกินสัดส่วนที่อนุญาต',
  no_spend_cap: 'ยังไม่มีเพดานงบของสกุลเงินนี้',
  daily_cap_exceeded: 'เกินเพดานงบรายวัน',
  monthly_cap_exceeded: 'เกินเพดานงบรายเดือน',
};

export const proposalStatusLabel = (value: string): string => lookup(PROPOSAL_STATUS, value);
export const killSwitchStateLabel = (value: string): string => lookup(KILL_SWITCH_STATE, value);
export const killSwitchReasonLabel = (value: string): string => lookup(KILL_SWITCH_REASON, value);
export const violationLabel = (value: string): string => lookup(VIOLATION, value);

/**
 * The note every kill-switch surface carries: v1 records the instruction, it cannot reach Meta.
 * Shown verbatim on the console card, the portal card and in the success message's spirit.
 */
export const ADS_MANAGER_NOTE =
  'ระบบบันทึกคำสั่งหยุดและไม่รับข้อเสนองบใหม่เท่านั้น ยังไม่ได้หยุดโฆษณาให้ ' +
  'ต้องเข้าไปหยุดแคมเปญใน Meta Ads Manager ด้วยตัวเองทุกครั้ง จนกว่าระบบจะได้สิทธิ์ปรับโฆษณา';

/**
 * Basis points as a signed percent ("+12.5%", "-30%"); "-" without a base. 10,000 bp = 100%.
 */
export function formatBasisPointChange(bp: number | null): string {
  if (bp === null) return '-';
  const formatted = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 }).format(
    Math.abs(bp) / 100,
  );
  return bp > 0 ? `+${formatted}%` : bp < 0 ? `-${formatted}%` : '0%';
}

/** ROAS in basis points as a multiple ("2.35×"); "-" without spend. */
export function formatRoas(bp: number | null): string {
  if (bp === null) return '-';
  return `${new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(bp / 10_000)}×`;
}
