import { z } from 'zod';
import { field } from './form-state';

/**
 * Pipeline forms (ADR 0036): Thai messages for people, the same limits as the API. The lists
 * mirror the API's enums; a stale list here only means the API refuses with its own message.
 */

export const DATA_SOURCES = [
  'referral',
  'inbound',
  'event',
  'public_website',
  'linkedin_manual',
  'other',
] as const;
export const SIZE_BANDS = [
  '1_10',
  '11_50',
  '51_200',
  '201_500',
  '501_1000',
  '1001_5000',
  '5001_plus',
] as const;
export const ACCOUNT_STATUSES = [
  'prospect',
  'researching',
  'engaged',
  'customer',
  'disqualified',
] as const;
export const DEAL_STAGES = [
  'lead',
  'contacted',
  'proposal_sent',
  'negotiating',
  'won',
  'lost',
] as const;
export const OPEN_STAGES = ['lead', 'contacted', 'proposal_sent', 'negotiating'] as const;
export const LOST_REASONS = [
  'no_budget',
  'timing',
  'no_response',
  'chose_competitor',
  'not_a_fit',
  'other',
] as const;

const blankToUndefined = <T extends string>(value: T): Exclude<T, ''> | undefined =>
  value === '' ? undefined : (value as Exclude<T, ''>);

const optionalText = (max: number, message: string) =>
  z.string().trim().max(max, message).transform(blankToUndefined);

const sourceFields = {
  source: z.enum(DATA_SOURCES, { error: 'กรุณาเลือกแหล่งที่มาของข้อมูล' }),
  sourceNote: optionalText(500, 'รายละเอียดแหล่งที่มายาวได้ไม่เกิน 500 ตัวอักษร'),
};

const otherNeedsNote = {
  check: (value: { source: string; sourceNote?: string | undefined }) =>
    value.source !== 'other' || value.sourceNote !== undefined,
  params: { path: ['sourceNote'], error: 'แหล่งที่มา "อื่นๆ" ต้องระบุรายละเอียด' },
};

/** Baht as typed ("12,000.50") to satang, exactly: no floating point touches money. */
export function bahtToSatang(input: string): number | undefined {
  const cleaned = input.replaceAll(',', '').trim();
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (match === null) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

const baht = z
  .string()
  .trim()
  .transform((value, context) => {
    const satang = bahtToSatang(value);
    if (satang === undefined) {
      context.addIssue({ code: 'custom', message: 'ใส่จำนวนเงินเป็นบาท เช่น 45000 หรือ 45,000.50' });
      return z.NEVER;
    }
    return satang;
  });

const accountForm = z
  .object({
    name: z.string().trim().min(1, 'กรุณากรอกชื่อองค์กร').max(200, 'ชื่อองค์กรยาวได้ไม่เกิน 200 ตัวอักษร'),
    website: z
      .union([
        z.literal(''),
        z.url({ protocol: /^https$/, error: 'เว็บไซต์ต้องขึ้นต้นด้วย https://' }).max(2048),
      ])
      .transform(blankToUndefined),
    industry: optionalText(100, 'อุตสาหกรรมยาวได้ไม่เกิน 100 ตัวอักษร'),
    sizeBand: z
      .union([z.literal(''), z.enum(SIZE_BANDS, { error: 'กรุณาเลือกขนาดองค์กร' })])
      .transform(blankToUndefined),
    region: optionalText(100, 'พื้นที่ยาวได้ไม่เกิน 100 ตัวอักษร'),
    ...sourceFields,
  })
  .refine(otherNeedsNote.check, otherNeedsNote.params);

export function parseAccountForm(form: FormData): ReturnType<typeof accountForm.safeParse> {
  return accountForm.safeParse({
    name: field(form, 'name'),
    website: field(form, 'website').trim(),
    industry: field(form, 'industry'),
    sizeBand: field(form, 'sizeBand'),
    region: field(form, 'region'),
    source: field(form, 'source'),
    sourceNote: field(form, 'sourceNote'),
  });
}

const accountReviewForm = z
  .object({
    status: z.enum(ACCOUNT_STATUSES, { error: 'กรุณาเลือกสถานะ' }),
    fitScore: z
      .string()
      .trim()
      .transform((value, context) => {
        if (value === '') return null;
        const score = Number(value);
        if (!Number.isInteger(score) || score < 0 || score > 100) {
          context.addIssue({ code: 'custom', message: 'คะแนนความเหมาะสมเป็นจำนวนเต็ม 0–100' });
          return z.NEVER;
        }
        return score;
      }),
    fitReason: z
      .string()
      .trim()
      .max(1000, 'เหตุผลยาวได้ไม่เกิน 1,000 ตัวอักษร')
      .transform((value) => (value === '' ? null : value)),
  })
  .refine((value) => (value.fitScore === null) === (value.fitReason === null), {
    path: ['fitReason'],
    error: 'คะแนนกับเหตุผลต้องใส่คู่กัน (หรือเว้นว่างทั้งคู่)',
  });

export function parseAccountReviewForm(
  form: FormData,
): ReturnType<typeof accountReviewForm.safeParse> {
  return accountReviewForm.safeParse({
    status: field(form, 'status'),
    fitScore: field(form, 'fitScore'),
    fitReason: field(form, 'fitReason'),
  });
}

const contactForm = z
  .object({
    fullName: z.string().trim().min(1, 'กรุณากรอกชื่อผู้ติดต่อ').max(200, 'ชื่อยาวได้ไม่เกิน 200 ตัวอักษร'),
    role: optionalText(200, 'ตำแหน่งยาวได้ไม่เกิน 200 ตัวอักษร'),
    email: z
      .union([z.literal(''), z.email({ error: 'อีเมลไม่ถูกรูปแบบ' }).max(254)])
      .transform(blankToUndefined),
    phone: z
      .union([
        z.literal(''),
        z
          .string()
          .max(32, 'เบอร์โทรยาวได้ไม่เกิน 32 ตัวอักษร')
          .regex(/^\+?[0-9][0-9 ().-]*[0-9]$/, 'เบอร์โทรไม่ถูกรูปแบบ'),
      ])
      .transform(blankToUndefined),
    ...sourceFields,
  })
  .refine(otherNeedsNote.check, otherNeedsNote.params);

export function parseContactForm(form: FormData): ReturnType<typeof contactForm.safeParse> {
  return contactForm.safeParse({
    fullName: field(form, 'fullName'),
    role: field(form, 'role'),
    email: field(form, 'email').trim(),
    phone: field(form, 'phone').trim(),
    source: field(form, 'source'),
    sourceNote: field(form, 'sourceNote'),
  });
}

const dealForm = z.object({
  title: z.string().trim().min(1, 'กรุณากรอกชื่อดีล').max(200, 'ชื่อดีลยาวได้ไม่เกิน 200 ตัวอักษร'),
  value: baht,
  offerText: optionalText(2000, 'รายละเอียดข้อเสนอยาวได้ไม่เกิน 2,000 ตัวอักษร'),
  expectedCloseDate: z
    .union([z.literal(''), z.iso.date({ error: 'วันที่ไม่ถูกต้อง' })])
    .transform(blankToUndefined),
});

export function parseDealForm(form: FormData): ReturnType<typeof dealForm.safeParse> {
  return dealForm.safeParse({
    title: field(form, 'title'),
    value: field(form, 'value'),
    offerText: field(form, 'offerText'),
    expectedCloseDate: field(form, 'expectedCloseDate').trim(),
  });
}

const stageForm = z
  .object({
    stage: z.enum(DEAL_STAGES, { error: 'กรุณาเลือกขั้นถัดไป' }),
    lostReason: z
      .union([z.literal(''), z.enum(LOST_REASONS, { error: 'กรุณาเลือกเหตุผล' })])
      .transform(blankToUndefined),
    lostNote: optionalText(1000, 'หมายเหตุยาวได้ไม่เกิน 1,000 ตัวอักษร'),
  })
  .refine((value) => value.stage !== 'lost' || value.lostReason !== undefined, {
    path: ['lostReason'],
    error: 'ดีลที่ไม่สำเร็จต้องระบุเหตุผล',
  })
  .transform((value) =>
    value.stage === 'lost'
      ? value
      : { stage: value.stage, lostReason: undefined, lostNote: undefined },
  );

export function parseStageForm(form: FormData): ReturnType<typeof stageForm.safeParse> {
  return stageForm.safeParse({
    stage: field(form, 'stage'),
    lostReason: field(form, 'lostReason'),
    lostNote: field(form, 'lostNote'),
  });
}

/** One label per line (or comma), trimmed, blanks dropped. */
function lines(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

const labelList = (what: string) =>
  z
    .array(z.string().max(100, `${what}แต่ละรายการยาวได้ไม่เกิน 100 ตัวอักษร`))
    .max(20, `${what}ได้ไม่เกิน 20 รายการ`);

const percent = z.coerce
  .number({ error: 'ใส่เป็นเปอร์เซ็นต์ 0–100' })
  .int('ใส่เป็นจำนวนเต็ม')
  .min(0, 'ใส่เป็นเปอร์เซ็นต์ 0–100')
  .max(100, 'ใส่เป็นเปอร์เซ็นต์ 0–100');

const icpForm = z
  .object({
    industries: labelList('อุตสาหกรรม'),
    sizeBands: z.array(z.enum(SIZE_BANDS, { error: 'ขนาดองค์กรไม่ถูกต้อง' })),
    regions: labelList('พื้นที่'),
    roles: labelList('ตำแหน่ง'),
    notes: optionalText(2000, 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร'),
    stageProbabilities: z.object({
      lead: percent,
      contacted: percent,
      proposal_sent: percent,
      negotiating: percent,
    }),
  })
  .refine(
    ({ stageProbabilities: p }) =>
      p.lead <= p.contacted && p.contacted <= p.proposal_sent && p.proposal_sent <= p.negotiating,
    {
      path: ['stageProbabilities'],
      error: 'โอกาสปิดการขายต้องไม่ลดลงเมื่อดีลขยับไปขั้นถัดไป',
    },
  );

export function parseIcpForm(form: FormData): ReturnType<typeof icpForm.safeParse> {
  return icpForm.safeParse({
    industries: lines(field(form, 'industries')),
    sizeBands: form.getAll('sizeBands').filter((value) => typeof value === 'string'),
    regions: lines(field(form, 'regions')),
    roles: lines(field(form, 'roles')),
    notes: field(form, 'notes'),
    stageProbabilities: Object.fromEntries(
      OPEN_STAGES.map((stage) => [stage, field(form, `probability_${stage}`)]),
    ),
  });
}

const outcomeForm = z.object({
  outcome: z.enum(['accepted', 'declined'], { error: 'กรุณาเลือกผลลัพธ์' }),
});

export function parseOutcomeForm(form: FormData): ReturnType<typeof outcomeForm.safeParse> {
  return outcomeForm.safeParse({ outcome: field(form, 'outcome') });
}
