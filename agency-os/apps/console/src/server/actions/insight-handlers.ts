import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { attempt, field, invalidForm } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/**
 * The work behind the audience tab's Server Actions (ADR 0035), free of Next.js: confirming or
 * rejecting a persona and retiring one. Every input, ids included, is validated: a Server Action
 * is a public POST endpoint. The API checks the permission (brand.profile.approve to decide).
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const decisionForm = z.object({
  decision: z.enum(['approve', 'reject'], { error: 'กรุณาเลือกยืนยันหรือไม่ยืนยัน' }),
  note: z
    .string()
    .trim()
    .max(2000, 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร')
    .transform((value) => (value === '' ? undefined : value)),
});

export function parsePersonaDecisionForm(
  form: FormData,
): ReturnType<typeof decisionForm.safeParse> {
  return decisionForm.safeParse({ decision: field(form, 'decision'), note: field(form, 'note') });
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

export function audiencePath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/audience`;
}

export async function decidePersona(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawPersonaId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawPersonaId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', personaId = ''] = checked;
  const input = parsePersonaDecisionForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.insight.decidePersona(
        tenantId,
        brandId,
        personaId,
        input.data.decision,
        input.data.note,
      );
    },
    input.data.decision === 'approve' ? 'ยืนยันกลุ่มลูกค้านี้แล้ว คอนเทนต์ใหม่เลือกใช้ได้' : 'บันทึกว่าไม่ยืนยันแล้ว',
  );
  return { state, revalidate: audiencePath(tenantId, brandId) };
}

export async function retirePersona(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawPersonaId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawPersonaId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', personaId = ''] = checked;
  const state = await attempt(async () => {
    await api.insight.retirePersona(tenantId, brandId, personaId);
  }, 'เลิกใช้กลุ่มลูกค้านี้แล้ว');
  return { state, revalidate: audiencePath(tenantId, brandId) };
}
