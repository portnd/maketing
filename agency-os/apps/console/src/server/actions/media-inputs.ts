import { z } from 'zod';
import { minorDigits } from '../money';
import { field } from './form-state';

/**
 * Form schemas for Media Engine L1's Server Actions (ADR 0042), with Thai messages. People type
 * money in the currency's main unit (baht) and percentages; the API takes minor units and basis
 * points, so the conversion is exact string arithmetic, never floating point.
 */

/** The API's limits (modules/media contract). */
export const MAX_SPEND_CAPS = 10;
export const MAX_ALLOWED_CAMPAIGNS = 200;
export const MAX_PROPOSAL_VALIDITY_DAYS = 30;
export const MAX_NOTE_CHARS = 2_000;
const MAX_MONEY_MINOR = 1_000_000_000_000;

export const STOP_REASONS = [
  'overspend',
  'performance_drop',
  'tracking_broken',
  'brand_safety',
  'policy_or_compliance',
  'billing_issue',
  'client_request',
  'other',
] as const;
export const RESUME_REASONS = ['issue_resolved', 'client_request', 'other'] as const;
export type KillSwitchReason = (typeof STOP_REASONS)[number] | (typeof RESUME_REASONS)[number];

/** ASCII letters and digits only, compared by UTF-16 code unit (input is plain form text). */
const allCodes = (value: string, from: number, to: number): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < from || code > to) return false;
  }
  return true;
};
const isDigits = (value: string): boolean => value.length > 0 && allCodes(value, 48, 57);

/**
 * A decimal as typed (`3,500.50`) scaled by `10 ** digits` without floating point; undefined when
 * it is not a plain non-negative decimal with at most `digits` places.
 */
export function scaleDecimal(raw: string, digits: number): number | undefined {
  const text = raw.trim().replaceAll(',', '');
  const [whole = '', fraction = '', ...rest] = text.split('.');
  if (rest.length > 0 || !isDigits(whole) || whole.length > 15) return undefined;
  if (text.includes('.') && (!isDigits(fraction) || fraction.length > digits)) return undefined;
  const scaled =
    BigInt(whole) * 10n ** BigInt(digits) +
    BigInt(digits === 0 ? '0' : fraction.padEnd(digits, '0'));
  return scaled > BigInt(Number.MAX_SAFE_INTEGER) ? undefined : Number(scaled);
}

const percentToBasisPoints = z.string().transform((value, context) => {
  const bp = scaleDecimal(value, 2);
  if (bp === undefined || bp < 1 || bp > 10_000) {
    context.addIssue({ code: 'custom', message: 'เปลี่ยนได้ 0.01–100% ทศนิยมไม่เกิน 2 ตำแหน่ง' });
    return z.NEVER;
  }
  return bp;
});

const validityDays = z.coerce
  .number({ error: 'อายุข้อเสนอต้องเป็นตัวเลข' })
  .int('อายุข้อเสนอต้องเป็นจำนวนวันเต็ม')
  .min(1, `อายุข้อเสนอต้องอยู่ระหว่าง 1–${String(MAX_PROPOSAL_VALIDITY_DAYS)} วัน`)
  .max(
    MAX_PROPOSAL_VALIDITY_DAYS,
    `อายุข้อเสนอต้องอยู่ระหว่าง 1–${String(MAX_PROPOSAL_VALIDITY_DAYS)} วัน`,
  );

const campaignId = z.string().regex(/^[0-9]{1,30}$/, 'รหัสแคมเปญต้องเป็นตัวเลข 1–30 หลัก');

export interface SpendCapInput {
  readonly currency: string;
  readonly dailyCapMinor: number;
  readonly monthlyCapMinor: number;
}

export interface GuardrailsInput {
  readonly maxChangeBp: number;
  readonly proposalValidityDays: number;
  readonly spendCaps: SpendCapInput[];
  readonly allowedCampaignIds: string[];
}

type Parsed<T> = z.ZodSafeParseResult<T>;

/** Rows of the caps table: currency, daily and monthly cap in the main unit. Blank rows are skipped. */
function parseSpendCaps(form: FormData, context: z.RefinementCtx): SpendCapInput[] {
  const texts = (name: string) =>
    form.getAll(name).map((value) => (typeof value === 'string' ? value.trim() : ''));
  const currencies = texts('capCurrency');
  const daily = texts('capDaily');
  const monthly = texts('capMonthly');
  const caps: SpendCapInput[] = [];
  currencies.forEach((rawCurrency, index) => {
    const dailyText = daily[index] ?? '';
    const monthlyText = monthly[index] ?? '';
    if (rawCurrency === '' && dailyText === '' && monthlyText === '') return;
    const currency = rawCurrency.toUpperCase();
    const path = [`spendCaps.${String(index)}`];
    if (currency.length !== 3 || !allCodes(currency, 65, 90)) {
      context.addIssue({ code: 'custom', path, message: 'สกุลเงินต้องเป็นรหัส 3 ตัวอักษร เช่น THB' });
      return;
    }
    const digits = minorDigits(currency);
    const dailyCapMinor = scaleDecimal(dailyText, digits);
    const monthlyCapMinor = scaleDecimal(monthlyText, digits);
    const inRange = (value: number | undefined): value is number =>
      value !== undefined && value >= 1 && value <= MAX_MONEY_MINOR;
    if (!inRange(dailyCapMinor) || !inRange(monthlyCapMinor)) {
      context.addIssue({
        code: 'custom',
        path,
        message: `เพดานของ ${currency} ต้องเป็นจำนวนเงินมากกว่า 0 ทศนิยมไม่เกิน ${String(digits)} ตำแหน่ง`,
      });
      return;
    }
    if (monthlyCapMinor < dailyCapMinor) {
      context.addIssue({
        code: 'custom',
        path,
        message: `เพดานรายเดือนของ ${currency} ต้องไม่น้อยกว่าเพดานรายวัน`,
      });
      return;
    }
    if (caps.some((cap) => cap.currency === currency)) {
      context.addIssue({ code: 'custom', path, message: `ตั้งเพดาน ${currency} ได้ครั้งเดียว` });
      return;
    }
    caps.push({ currency, dailyCapMinor, monthlyCapMinor });
  });
  if (caps.length > MAX_SPEND_CAPS) {
    context.addIssue({
      code: 'custom',
      path: ['spendCaps'],
      message: `ตั้งเพดานได้ไม่เกิน ${String(MAX_SPEND_CAPS)} สกุลเงิน`,
    });
  }
  return caps;
}

/** Ticked campaigns plus extra ids typed one per line or separated by commas, deduplicated. */
function parseCampaignIds(form: FormData, context: z.RefinementCtx): string[] {
  const ticked = form.getAll('campaignId').filter((value) => typeof value === 'string');
  const typed = field(form, 'extraCampaignIds')
    .split(/[\s,]+/)
    .filter((value) => value !== '');
  const ids = [...new Set([...ticked, ...typed])].sort();
  for (const value of ids) {
    if (!campaignId.safeParse(value).success) {
      context.addIssue({
        code: 'custom',
        path: ['extraCampaignIds'],
        message: `"${value.slice(0, 40)}" ไม่ใช่รหัสแคมเปญ (ตัวเลข 1–30 หลัก)`,
      });
      return [];
    }
  }
  if (ids.length > MAX_ALLOWED_CAMPAIGNS) {
    context.addIssue({
      code: 'custom',
      path: ['extraCampaignIds'],
      message: `อนุญาตได้ไม่เกิน ${String(MAX_ALLOWED_CAMPAIGNS)} แคมเปญ`,
    });
  }
  return ids;
}

/** The guardrails form: maximum change (%), validity (days), caps per currency, allowed campaigns. */
export function parseGuardrailsForm(form: FormData): Parsed<GuardrailsInput> {
  const schema = z
    .object({ maxChangeBp: percentToBasisPoints, proposalValidityDays: validityDays })
    .transform((value, context) => ({
      ...value,
      spendCaps: parseSpendCaps(form, context),
      allowedCampaignIds: parseCampaignIds(form, context),
    }));
  return schema.safeParse({
    maxChangeBp: field(form, 'maxChangePercent'),
    proposalValidityDays: field(form, 'proposalValidityDays'),
  });
}

const killSwitchForm = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('stopped'),
    reason: z.enum(STOP_REASONS, { error: 'กรุณาเลือกเหตุผลที่หยุดโฆษณา' }),
    confirm: z.literal('yes', { error: 'กรุณากดยืนยันอีกครั้ง' }),
  }),
  z.object({
    state: z.literal('active'),
    reason: z.enum(RESUME_REASONS, { error: 'กรุณาเลือกเหตุผลที่กลับมาเปิด' }),
    confirm: z.literal('yes', { error: 'กรุณากดยืนยันอีกครั้ง' }),
  }),
]);

/**
 * Stop or resume: the target state, a reason from the closed list and the in-page confirmation
 * (the confirm button's own value), so a single stray click never changes the switch.
 */
export function parseKillSwitchForm(
  form: FormData,
): Parsed<{ state: 'stopped' | 'active'; reason: KillSwitchReason }> {
  const parsed = killSwitchForm.safeParse({
    state: field(form, 'state'),
    reason: field(form, 'reason'),
    confirm: field(form, 'confirm'),
  });
  if (!parsed.success) return { success: false, error: parsed.error };
  return { success: true, data: { state: parsed.data.state, reason: parsed.data.reason } };
}

const optionalNote = z
  .string()
  .trim()
  .max(MAX_NOTE_CHARS, 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร')
  .transform((value) => (value === '' ? undefined : value));

const decisionForm = z
  .object({
    decision: z.enum(['approve', 'reject'], { error: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' }),
    note: optionalNote,
  })
  .refine((value) => value.decision === 'approve' || value.note !== undefined, {
    path: ['note'],
    error: 'กรุณาบอกเหตุผลที่ไม่อนุมัติ',
  });

export function parseProposalDecisionForm(
  form: FormData,
): ReturnType<typeof decisionForm.safeParse> {
  return decisionForm.safeParse({ decision: field(form, 'decision'), note: field(form, 'note') });
}

const appliedForm = z.object({
  note: z
    .string()
    .trim()
    .min(1, 'กรุณาบันทึกว่าปรับงบอะไรใน Ads Manager')
    .max(MAX_NOTE_CHARS, 'บันทึกยาวได้ไม่เกิน 2,000 ตัวอักษร'),
});

export function parseAppliedForm(form: FormData): ReturnType<typeof appliedForm.safeParse> {
  return appliedForm.safeParse({ note: field(form, 'note') });
}

/** `?window=28` shows 28 days; anything else the default 7. */
export function parseWindowQuery(
  query: Readonly<Record<string, string | string[] | undefined>>,
): 7 | 28 {
  return query['window'] === '28' ? 28 : 7;
}
