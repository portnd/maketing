import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { attempt, field, invalidForm } from '../actions/form-state';
import type { Outcome } from '../actions/handlers';
import { id } from '../actions/inputs';
import { portalBrandPath } from './access';

/**
 * The client keeps its own offers (ADR 0058): add one, switch it off or on. Free of Next.js so it
 * is tested directly; every input is checked here and again by the API, which decides who may.
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const day = z.union([z.literal(''), z.iso.date({ error: 'กรุณาเลือกวันที่' })]);

const promotionForm = z
  .object({
    name: z.string().trim().min(1, 'กรุณาตั้งชื่อโปร').max(120, 'ชื่อโปรยาวได้ไม่เกิน 120 ตัวอักษร'),
    offer: z
      .string()
      .trim()
      .min(1, 'บอกหน่อยว่าลูกค้าได้อะไร ราคาเท่าไร')
      .max(1_000, 'รายละเอียดยาวได้ไม่เกิน 1,000 ตัวอักษร'),
    startsOn: day,
    endsOn: day,
  })
  .refine((form) => form.endsOn === '' || form.startsOn === '' || form.endsOn >= form.startsOn, {
    path: ['endsOn'],
    error: 'วันสุดท้ายต้องไม่ก่อนวันเริ่ม',
  });

/** Who added it, as the page knows it: the client, or the team looking at the portal. */
const origin = z.enum(['client', 'team']);

export function promotionsPath(tenantId: string, brandId: string): string {
  return portalBrandPath(tenantId, brandId, '/promotions');
}

function ids(...values: readonly unknown[]): string[] | undefined {
  const parsed = values.map((value) => id.safeParse(value));
  return parsed.every((result) => result.success) ? parsed.map((result) => result.data) : undefined;
}

export async function addPromotion(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawOrigin: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  const who = origin.safeParse(rawOrigin);
  if (checked === undefined || !who.success) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = promotionForm.safeParse({
    name: field(form, 'name'),
    offer: field(form, 'offer'),
    startsOn: field(form, 'startsOn'),
    endsOn: field(form, 'endsOn'),
  });
  if (!input.success) return { state: invalidForm(input.error) };
  const { name, offer, startsOn, endsOn } = input.data;
  const state = await attempt(async () => {
    await api.addPromotion(tenantId, brandId, {
      name,
      offer,
      origin: who.data,
      ...(startsOn !== '' && { startsOn }),
      ...(endsOn !== '' && { endsOn }),
    });
  }, 'บันทึกโปรแล้ว ทีมงานจะใช้โปรนี้ในงานต่อจากนี้');
  return { state, revalidate: promotionsPath(tenantId, brandId) };
}

/** Switches an offer off (the shop stopped it) or back on; nothing is deleted. */
export async function switchPromotion(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawPromotionId: unknown,
  rawActive: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawPromotionId);
  if (checked === undefined || typeof rawActive !== 'boolean') return BAD_REFERENCE;
  const [tenantId = '', brandId = '', promotionId = ''] = checked;
  const state = await attempt(
    async () => {
      await api.updatePromotion(tenantId, brandId, promotionId, { active: rawActive });
    },
    rawActive ? 'เปิดโปรนี้อีกครั้งแล้ว' : 'ปิดโปรนี้แล้ว ทีมงานจะไม่ใช้โปรนี้ในงานใหม่',
  );
  return { state, revalidate: promotionsPath(tenantId, brandId) };
}
