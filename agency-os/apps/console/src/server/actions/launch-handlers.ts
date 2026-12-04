import {
  B2B_CONVERSIONS,
  B2C_CONVERSIONS,
  type B2bConversion,
  type B2cConversion,
} from '../../ui/conversions';
import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { ApiProblem, problemMessage } from '../api/problem';
import { field, invalidForm, type FormState } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/**
 * The work behind the launch tab's Server Actions (ADR 0044 as amended by ADR 0047), free of
 * Next.js, and the parts the research tab shares (reasons, the brief/scope form). Every input,
 * ids included, is validated: a Server Action is a public POST endpoint. The API checks
 * permissions (web.launch.manage to run the launch).
 */

export const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};
const UNREACHABLE = 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';

/**
 * Thai explanations for the API's reasons on launch and research actions; other refusals fall
 * back to the generic message for their code.
 */
export const LAUNCH_REASONS: Readonly<Record<string, string>> = {
  scope_locked: 'แก้ขอบเขตงานวิจัยได้เฉพาะตอนกำลังเก็บข้อมูล ให้เปิดงานวิจัยที่อนุมัติแล้วกลับมาก่อน',
  scope_missing: 'ยังไม่มีขอบเขตงานวิจัย กรุณาบันทึกก่อน',
  research_not_approved: 'งานวิจัยแบรนด์ยังไม่ได้รับอนุมัติ อนุมัติในแท็บวิจัยแบรนด์ก่อน',
  research_program_not_found: 'ยังไม่มีงานวิจัยแบรนด์',
  brief_locked: 'แก้โจทย์ได้เฉพาะขั้นรับโจทย์ ให้ย้อนกลับไปขั้นรับโจทย์ก่อน',
  brief_missing: 'ยังไม่มีโจทย์ กรุณาบันทึก Launch Brief ก่อน',
  gate_pending: 'มีคำขออนุมัติค้างอยู่ ต้องตัดสินก่อน',
  gate_not_pending: 'ไม่มีคำขออนุมัติที่รออยู่',
  invalid_stage_transition: 'ขั้นปัจจุบันทำรายการนี้ไม่ได้',
  dossier_checks_failed: 'Research Dossier ยังไม่ผ่านด่านคุณภาพ ดูรายการที่ไม่ผ่านในหน้านี้',
  research_closed: 'บันทึกงานวิจัยได้เฉพาะตอนกำลังเก็บข้อมูล (ยังไม่ส่งหรือยังไม่อนุมัติ)',
  no_current_site: 'ขอบเขตงานวิจัยยังไม่ระบุเว็บเดิม จึงยังวัดความเร็วไม่ได้',
  run_pending: 'กำลังวัดความเร็วอยู่ รอผลก่อน',
  limit_reached: 'ถึงจำนวนสูงสุดแล้ว',
  already_sent: 'หัวข้อนี้ส่งไปคอนเทนต์แล้ว',
  opportunity_excluded: 'หัวข้อที่ตัดออกส่งไปคอนเทนต์ไม่ได้',
  audience_not_targeted: 'ขอบเขตงานวิจัยไม่ได้กำหนดกลุ่มเป้าหมายนี้',
  nothing_to_capture: 'ยังไม่มีคำตอบจากผู้ช่วย AI ให้บันทึกเป็น baseline',
  conversion_audience_mismatch:
    'Conversion หลักไม่ตรงกับกลุ่ม (B2C: เพิ่มเพื่อน LINE หรือขอจอง, B2B: ขอใบเสนอราคา)',
  health_condition_segmentation: 'ห้ามแบ่งกลุ่มตามภาวะสุขภาพ ใช้มุมความเครียดหรือการพักผ่อนแทน',
};

/** Runs a launch API call: known reasons in Thai, other refusals by code, never internals. */
export async function launchAttempt(
  call: () => Promise<unknown>,
  success: string,
): Promise<FormState> {
  try {
    await call();
    return { status: 'success', message: success };
  } catch (error) {
    if (!(error instanceof ApiProblem)) return { status: 'error', message: UNREACHABLE };
    const known = error.reason === undefined ? undefined : LAUNCH_REASONS[error.reason];
    return { status: 'error', message: known ?? problemMessage(error) };
  }
}

export function ids(...values: readonly unknown[]): readonly string[] | undefined {
  const parsed: string[] = [];
  for (const value of values) {
    const result = id.safeParse(value);
    if (!result.success) return undefined;
    parsed.push(result.data);
  }
  return parsed;
}

export function launchPath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/launch`;
}

/** Non-empty trimmed lines of a textarea, each once. */
export function lines(value: string): string[] {
  const kept: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '' && !kept.includes(trimmed)) kept.push(trimmed);
  }
  return kept;
}

const description = z
  .string()
  .trim()
  .min(1, 'กรุณาบรรยายกลุ่มนี้')
  .max(300, 'คำบรรยายยาวได้ไม่เกิน 300 ตัวอักษร');

const intakeForm = z
  .object({
    goals: z
      .array(z.string().max(200, 'เป้าหมายแต่ละข้อยาวได้ไม่เกิน 200 ตัวอักษร'))
      .min(1, 'กรุณาใส่เป้าหมายอย่างน้อย 1 ข้อ')
      .max(3, 'เป้าหมายได้ไม่เกิน 3 ข้อ'),
    b2c: z.boolean(),
    b2cConversion: z.enum(B2C_CONVERSIONS, { error: 'กรุณาเลือก conversion หลัก' }),
    b2cDescription: z.string().trim(),
    b2b: z.boolean(),
    b2bConversion: z.enum(B2B_CONVERSIONS, { error: 'กรุณาเลือก conversion หลัก' }),
    b2bDescription: z.string().trim(),
    currentSiteUrl: z
      .union([
        z.literal(''),
        z.url({ protocol: /^https$/, error: 'เว็บเดิมต้องขึ้นต้นด้วย https://' }).max(2048),
      ])
      .transform((value) => (value === '' ? null : value)),
    constraints: z
      .array(z.string().max(300, 'ข้อจำกัดแต่ละข้อยาวได้ไม่เกิน 300 ตัวอักษร'))
      .max(10, 'ข้อจำกัดได้ไม่เกิน 10 ข้อ'),
  })
  .superRefine((value, context) => {
    if (!value.b2c && !value.b2b) {
      context.addIssue({
        code: 'custom',
        path: ['audiences'],
        message: 'เลือกกลุ่มเป้าหมายอย่างน้อย 1 กลุ่ม',
      });
    }
    if (value.b2c && !description.safeParse(value.b2cDescription).success) {
      context.addIssue({
        code: 'custom',
        path: ['b2cDescription'],
        message: 'กรุณาบรรยายกลุ่ม B2C (ไม่เกิน 300 ตัวอักษร)',
      });
    }
    if (value.b2b && !description.safeParse(value.b2bDescription).success) {
      context.addIssue({
        code: 'custom',
        path: ['b2bDescription'],
        message: 'กรุณาบรรยายกลุ่ม B2B (ไม่เกิน 300 ตัวอักษร)',
      });
    }
  });

/** The brief or scope as the API takes it (both have the D14 fields). */
export interface BriefInput {
  readonly goals: string[];
  readonly audiences: (
    | {
        readonly audience: 'b2c';
        readonly primaryConversion: B2cConversion;
        readonly description: string;
      }
    | {
        readonly audience: 'b2b';
        readonly primaryConversion: B2bConversion;
        readonly description: string;
      }
  )[];
  readonly currentSiteUrl: string | null;
  readonly constraints: string[];
}

/** The intake/scope form, checked and shaped for the API, or the form's errors. */
export function briefFromForm(
  form: FormData,
):
  | { readonly ok: true; readonly input: BriefInput }
  | { readonly ok: false; readonly state: FormState } {
  const parsed = parseIntakeForm(form);
  if (!parsed.success) return { ok: false, state: invalidForm(parsed.error) };
  const data = parsed.data;
  return {
    ok: true,
    input: {
      goals: data.goals,
      audiences: [
        ...(data.b2c
          ? [
              {
                audience: 'b2c' as const,
                primaryConversion: data.b2cConversion,
                description: data.b2cDescription,
              },
            ]
          : []),
        ...(data.b2b
          ? [
              {
                audience: 'b2b' as const,
                primaryConversion: data.b2bConversion,
                description: data.b2bDescription,
              },
            ]
          : []),
      ],
      currentSiteUrl: data.currentSiteUrl,
      constraints: data.constraints,
    },
  };
}

export function parseIntakeForm(form: FormData): ReturnType<typeof intakeForm.safeParse> {
  return intakeForm.safeParse({
    goals: lines(field(form, 'goals')),
    b2c: field(form, 'b2c') === 'on',
    b2cConversion: field(form, 'b2cConversion'),
    b2cDescription: field(form, 'b2cDescription'),
    b2b: field(form, 'b2b') === 'on',
    b2bConversion: field(form, 'b2bConversion'),
    b2bDescription: field(form, 'b2bDescription'),
    currentSiteUrl: field(form, 'currentSiteUrl').trim(),
    constraints: lines(field(form, 'constraints')),
  });
}

export const note = z
  .string()
  .trim()
  .max(500, 'หมายเหตุยาวได้ไม่เกิน 500 ตัวอักษร')
  .transform((value) => (value === '' ? undefined : value));

const reopenForm = z.object({
  to: z.enum(['intake', 'research'], { error: 'กรุณาเลือกขั้นที่จะย้อนกลับ' }),
  reason: z.enum(
    ['brief_changed', 'new_evidence', 'quality_issue', 'persona_changed', 'client_request'],
    {
      error: 'กรุณาเลือกเหตุผล',
    },
  ),
  note,
});

export type Ids = readonly [string, string];

export function brand(rawTenantId: unknown, rawBrandId: unknown): Ids | undefined {
  const checked = ids(rawTenantId, rawBrandId);
  return checked === undefined ? undefined : [checked[0] ?? '', checked[1] ?? ''];
}

async function run(ref: Ids, call: () => Promise<unknown>, success: string): Promise<Outcome> {
  return { state: await launchAttempt(call, success), revalidate: launchPath(ref[0], ref[1]) };
}

export async function saveIntake(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const brief = briefFromForm(form);
  if (!brief.ok) return { state: brief.state };
  return run(
    ref,
    () => api.launch.saveIntake(ref[0], ref[1], brief.input),
    'บันทึกโจทย์แล้ว พร้อม baseline 28/90 วันจากข้อมูลการตลาด',
  );
}

export async function approveIntake(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  return run(
    ref,
    () => api.launch.approveIntake(ref[0], ref[1]),
    'อนุมัติโจทย์แล้ว โปรเจกต์รองานวิจัยแบรนด์ที่อนุมัติแล้ว',
  );
}

export async function reopen(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const input = reopenForm.safeParse({
    to: field(form, 'to'),
    reason: field(form, 'reason'),
    note: field(form, 'note'),
  });
  if (!input.success) return { state: invalidForm(input.error) };
  const { note: text, ...rest } = input.data;
  return run(
    ref,
    () => api.launch.reopen(ref[0], ref[1], text === undefined ? rest : { ...rest, note: text }),
    'ย้อนขั้นแล้ว',
  );
}

export async function startStrategy(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  return run(ref, () => api.launch.startStrategy(ref[0], ref[1]), 'เริ่มขั้นวางกลยุทธ์แล้ว');
}
