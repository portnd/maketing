import type { ApiClient } from '../api/client';
import { attempt, invalidForm } from './form-state';
import { parseGrowthSettingsForm, parseLessonDecisionForm, trendStatus } from './growth-inputs';
import type { Outcome } from './handlers';
import { id } from './inputs';

/**
 * The work behind the Growth Content Loop's Server Actions (ADR 0040), free of Next.js. Every
 * input, ids included, is validated: a Server Action is a public POST endpoint.
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

function ids(...values: readonly unknown[]): readonly string[] | undefined {
  const parsed: string[] = [];
  for (const value of values) {
    const result = id.safeParse(value);
    if (!result.success) return undefined;
    parsed.push(result.data);
  }
  return parsed;
}

export function growthPath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/growth`;
}

const STATUS_SET = {
  new: 'ย้ายกลับเป็นเทรนด์ใหม่แล้ว',
  used: 'บันทึกว่าใช้เทรนด์นี้แล้ว',
  dismissed: 'ซ่อนเทรนด์นี้จากบอร์ดแล้ว',
} as const;

export async function setTrendStatus(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawSignalId: unknown,
  rawStatus: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawSignalId);
  const status = trendStatus.safeParse(rawStatus);
  if (checked === undefined || !status.success) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', signalId = ''] = checked;
  const state = await attempt(async () => {
    await api.growth.setTrendStatus(tenantId, brandId, signalId, status.data);
  }, STATUS_SET[status.data]);
  return { state, revalidate: growthPath(tenantId, brandId) };
}

export async function decideLesson(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawLessonId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawLessonId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', lessonId = ''] = checked;
  const input = parseLessonDecisionForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.growth.decideLesson(
        tenantId,
        brandId,
        lessonId,
        input.data.decision,
        input.data.note,
      );
    },
    input.data.decision === 'approve' ? 'บันทึกการอนุมัติแล้ว' : 'บันทึกว่าไม่อนุมัติแล้ว',
  );
  return { state, revalidate: growthPath(tenantId, brandId) };
}

export async function proposeLessonRetirement(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawLessonId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawLessonId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', lessonId = ''] = checked;
  const state = await attempt(async () => {
    await api.growth.proposeRetirement(tenantId, brandId, lessonId);
  }, 'ส่งคำขอเลิกใช้บทเรียนนี้แล้ว ผู้มีสิทธิ์อนุมัติจะตัดสินใจ');
  return { state, revalidate: growthPath(tenantId, brandId) };
}

export async function saveGrowthSettings(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseGrowthSettingsForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.growth.saveSettings(tenantId, brandId, input.data);
  }, 'บันทึกการตั้งค่าแล้ว ลิงก์ติดตามของคอนเทนต์จะใช้หน้า landing ใหม่');
  return { state, revalidate: growthPath(tenantId, brandId) };
}
