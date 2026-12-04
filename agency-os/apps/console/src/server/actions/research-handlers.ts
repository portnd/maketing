import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { field, invalidForm } from './form-state';
import type { Outcome } from './handlers';
import {
  BAD_REFERENCE,
  brand,
  briefFromForm,
  ids,
  launchAttempt,
  note,
  type Ids,
} from './launch-handlers';

/**
 * The work behind the research tab's Server Actions (ADR 0046), free of Next.js. Every input, ids
 * included, is validated: a Server Action is a public POST endpoint. The API checks permissions
 * (research.write to record, research.manage to submit, decide and reopen).
 */

export function researchPath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/research`;
}

const decisionForm = z.object({
  decision: z.enum(['approve', 'reject'], { error: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' }),
  note,
});

const reopenForm = z.object({
  reason: z.enum(
    ['brief_changed', 'new_evidence', 'quality_issue', 'persona_changed', 'client_request'],
    { error: 'กรุณาเลือกเหตุผล' },
  ),
});

const waiverForm = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร')
    .max(500, 'เหตุผลยาวได้ไม่เกิน 500 ตัวอักษร'),
});

const strategy = z.enum(['mobile', 'desktop'], { error: 'กรุณาเลือกมือถือหรือเดสก์ท็อป' });

async function run(ref: Ids, call: () => Promise<unknown>, success: string): Promise<Outcome> {
  return { state: await launchAttempt(call, success), revalidate: researchPath(ref[0], ref[1]) };
}

export async function saveScope(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const scope = briefFromForm(form);
  if (!scope.ok) return { state: scope.state };
  return run(
    ref,
    () => api.research.saveScope(ref[0], ref[1], scope.input),
    'บันทึกขอบเขตงานวิจัยแล้ว พร้อม baseline 28/90 วันจากข้อมูลการตลาด',
  );
}

export async function submitResearch(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  return run(ref, () => api.research.submit(ref[0], ref[1]), 'ส่ง Research Dossier ขออนุมัติแล้ว');
}

export async function decideResearch(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const input = decisionForm.safeParse({
    decision: field(form, 'decision'),
    note: field(form, 'note'),
  });
  if (!input.success) return { state: invalidForm(input.error) };
  return run(
    ref,
    () => api.research.decide(ref[0], ref[1], input.data.decision, input.data.note),
    input.data.decision === 'approve'
      ? 'อนุมัติงานวิจัยแล้ว ทุก engine ใช้ Dossier ฉบับนี้ได้'
      : 'บันทึกว่าไม่อนุมัติแล้ว งานวิจัยกลับไปเก็บข้อมูลต่อ',
  );
}

export async function reopenResearch(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const ref = brand(rawTenantId, rawBrandId);
  if (ref === undefined) return BAD_REFERENCE;
  const input = reopenForm.safeParse({ reason: field(form, 'reason') });
  if (!input.success) return { state: invalidForm(input.error) };
  return run(
    ref,
    () => api.research.reopen(ref[0], ref[1], input.data.reason),
    'เปิดงานวิจัยกลับมาเก็บข้อมูลแล้ว',
  );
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
    () => api.research.setPerformanceWaiver(ref[0], ref[1], input.data.reason),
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
  return run(
    ref,
    () => api.research.setPerformanceWaiver(ref[0], ref[1], null),
    'ยกเลิกการยกเว้นแล้ว',
  );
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
    () => api.research.sendToContent(tenantId, brandId, opportunityId),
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
  return run(ref, () => api.research.captureGeoBaseline(ref[0], ref[1]), 'บันทึก GEO baseline แล้ว');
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
    () => api.research.requestPerformanceRun(ref[0], ref[1], input.data),
    'เริ่มวัดความเร็วแล้ว ผลจะขึ้นในไม่กี่นาที',
  );
}
