import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { ApiProblem, problemMessage } from '../api/problem';
import { field, invalidForm, type FormState } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/**
 * The work behind the launch tab's Server Actions (ADR 0044), free of Next.js. Every input, ids
 * included, is validated: a Server Action is a public POST endpoint. The API checks permissions
 * (web.launch.manage to run the launch, web.launch.approve_client to confirm personas).
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};
const UNREACHABLE = 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';

/**
 * Thai explanations for the API's reasons on launch actions; other refusals fall back to the
 * generic message for their code.
 */
export const LAUNCH_REASONS: Readonly<Record<string, string>> = {
  brief_locked: 'แก้โจทย์ได้เฉพาะขั้นรับโจทย์ ให้ย้อนกลับไปขั้นรับโจทย์ก่อน',
  brief_missing: 'ยังไม่มีโจทย์ กรุณาบันทึก Launch Brief ก่อน',
  gate_pending: 'มีคำขออนุมัติค้างอยู่ ต้องตัดสินก่อน',
  gate_not_pending: 'ไม่มีคำขออนุมัติที่รออยู่',
  invalid_stage_transition: 'ขั้นปัจจุบันทำรายการนี้ไม่ได้',
  dossier_checks_failed: 'Research Dossier ยังไม่ผ่านด่านคุณภาพ ดูรายการที่ไม่ผ่านในหน้านี้',
  personas_not_confirmed: 'ยังมีกลุ่มเป้าหมายที่ไม่มีกลุ่มลูกค้าที่ยืนยันแล้ว',
  research_closed: 'บันทึกงานวิจัยได้เฉพาะขั้นรับโจทย์หรือวิจัย และต้องไม่มีคำขออนุมัติค้าง',
  no_current_site: 'โจทย์ยังไม่ระบุเว็บเดิม จึงยังวัดความเร็วไม่ได้',
  run_pending: 'กำลังวัดความเร็วอยู่ รอผลก่อน',
  limit_reached: 'ถึงจำนวนสูงสุดแล้ว',
  already_sent: 'หัวข้อนี้ส่งไปคอนเทนต์แล้ว',
  opportunity_excluded: 'หัวข้อที่ตัดออกส่งไปคอนเทนต์ไม่ได้',
  audience_not_targeted: 'โจทย์ไม่ได้กำหนดกลุ่มเป้าหมายนี้',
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

function ids(...values: readonly unknown[]): readonly string[] | undefined {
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
    b2cConversion: z.enum(['line_add', 'booking_request'], { error: 'กรุณาเลือก conversion หลัก' }),
    b2cDescription: z.string().trim(),
    b2b: z.boolean(),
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

export function parseIntakeForm(form: FormData): ReturnType<typeof intakeForm.safeParse> {
  return intakeForm.safeParse({
    goals: lines(field(form, 'goals')),
    b2c: field(form, 'b2c') === 'on',
    b2cConversion: field(form, 'b2cConversion'),
    b2cDescription: field(form, 'b2cDescription'),
    b2b: field(form, 'b2b') === 'on',
    b2bDescription: field(form, 'b2bDescription'),
    currentSiteUrl: field(form, 'currentSiteUrl').trim(),
    constraints: lines(field(form, 'constraints')),
  });
}

const note = z
  .string()
  .trim()
  .max(500, 'หมายเหตุยาวได้ไม่เกิน 500 ตัวอักษร')
  .transform((value) => (value === '' ? undefined : value));

const decisionForm = z.object({
  decision: z.enum(['approve', 'reject'], { error: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' }),
  note,
});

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

const waiverForm = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร')
    .max(500, 'เหตุผลยาวได้ไม่เกิน 500 ตัวอักษร'),
});

const gate = z.enum(['research_approved', 'personas_confirmed']);
const strategy = z.enum(['mobile', 'desktop'], { error: 'กรุณาเลือกมือถือหรือเดสก์ท็อป' });

type Ids = readonly [string, string];

function brand(rawTenantId: unknown, rawBrandId: unknown): Ids | undefined {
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
  const input = parseIntakeForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const data = input.data;
  const audiences = [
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
            primaryConversion: 'b2b_quote' as const,
            description: data.b2bDescription,
          },
        ]
      : []),
  ];
  return run(
    ref,
    () =>
      api.launch.saveIntake(ref[0], ref[1], {
        goals: data.goals,
        audiences,
        currentSiteUrl: data.currentSiteUrl,
        constraints: data.constraints,
      }),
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
  return run(ref, () => api.launch.approveIntake(ref[0], ref[1]), 'อนุมัติโจทย์แล้ว เริ่มขั้นวิจัย');
}

export async function submitGate(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawGate: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  const parsed = gate.safeParse(rawGate);
  if (ref === undefined || !parsed.success) return BAD_REFERENCE;
  return run(
    ref,
    () => api.launch.submitGate(ref[0], ref[1], parsed.data),
    parsed.data === 'research_approved'
      ? 'ส่ง Research Dossier ขออนุมัติแล้ว'
      : 'ส่งให้ลูกค้ายืนยันกลุ่มลูกค้าแล้ว',
  );
}

export async function decideGate(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawGate: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  const parsed = gate.safeParse(rawGate);
  if (ref === undefined || !parsed.success) return BAD_REFERENCE;
  const input = decisionForm.safeParse({
    decision: field(form, 'decision'),
    note: field(form, 'note'),
  });
  if (!input.success) return { state: invalidForm(input.error) };
  return run(
    ref,
    () => api.launch.decideGate(ref[0], ref[1], parsed.data, input.data.decision, input.data.note),
    input.data.decision === 'approve' ? 'อนุมัติแล้ว' : 'บันทึกว่าไม่อนุมัติแล้ว',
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

export async function setWaiver(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const input = waiverForm.safeParse({ reason: field(form, 'reason') });
  if (!input.success) return { state: invalidForm(input.error) };
  return run(
    ref,
    () => api.launch.setPerformanceWaiver(ref[0], ref[1], input.data.reason),
    'บันทึกการยกเว้นการวัดความเร็วแล้ว',
  );
}

export async function clearWaiver(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  return run(ref, () => api.launch.setPerformanceWaiver(ref[0], ref[1], null), 'ยกเลิกการยกเว้นแล้ว');
}

export async function sendToContent(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawOpportunityId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawOpportunityId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', opportunityId = ''] = checked;
  return run(
    [tenantId, brandId],
    () => api.launch.sendToContent(tenantId, brandId, opportunityId),
    'ส่งไปเป็นไอเดียในแท็บคอนเทนต์แล้ว',
  );
}

export async function captureGeoBaseline(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  return run(ref, () => api.launch.captureGeoBaseline(ref[0], ref[1]), 'บันทึก GEO baseline แล้ว');
}

export async function requestPerformanceRun(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const input = strategy.safeParse(field(form, 'strategy'));
  if (!input.success) {
    return { state: { status: 'error', message: 'กรุณาเลือกมือถือหรือเดสก์ท็อป' } };
  }
  return run(
    ref,
    () => api.launch.requestPerformanceRun(ref[0], ref[1], input.data),
    'เริ่มวัดความเร็วแล้ว ผลจะขึ้นในไม่กี่นาที',
  );
}
