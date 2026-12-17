import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { attemptMedia } from './attempt-media';
import { contentPath } from './content-handlers';
import { field, invalidForm } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/** How many files an item holds (modules/content): a post, or a whole set (ADR 0055). */
export const MAX_MEDIA_FILES = { post: 10, set: 30 } as const;

// The API knows the item's format and applies the smaller limit to a post.
const request = z.tuple([id, id, id, z.array(id).max(MAX_MEDIA_FILES.set)]);

/** Sets a post's files in order (ADR 0053). The API checks the status, the format and the brand. */
export async function setContentMedia(
  api: ApiClient,
  ...raw: readonly unknown[]
): Promise<Outcome> {
  const input = request.safeParse(raw);
  if (!input.success) {
    return { state: { status: 'error', message: 'ใส่ไฟล์ได้ไม่เกิน 30 ไฟล์ กรุณารีเฟรชหน้าแล้วลองใหม่' } };
  }
  const [tenantId, brandId, itemId, assetIds] = input.data;
  const revalidate = `${contentPath(tenantId, brandId)}/${itemId}`;
  const state = await attemptMedia(async () => {
    await api.contentMedia.setItemMedia(tenantId, brandId, itemId, assetIds);
  }, 'บันทึกสื่อของโพสต์แล้ว');
  return { state, revalidate };
}

const reviewForm = z
  .object({
    verdict: z.enum(['pass', 'fix'], { error: 'กรุณาเลือกว่าผ่านหรือให้แก้' }),
    heard: z.boolean(),
    hasSound: z.boolean(),
    fix: z.string().trim().max(300, 'ยาวได้ไม่เกิน 300 ตัวอักษร'),
  })
  .refine((value) => value.verdict === 'pass' || value.fix !== '', {
    path: ['fix'],
    error: 'กรุณาบอกว่าต้องแก้ไขอะไร',
  })
  .refine((value) => value.verdict === 'fix' || value.fix === '', {
    path: ['fix'],
    error: 'ถ้ายังมีเรื่องต้องแก้ ให้กด "ให้แก้ก่อน"',
  })
  .refine((value) => value.verdict === 'fix' || !value.hasSound || value.heard, {
    path: ['heard'],
    error: 'คลิปนี้มีเสียง กรุณาฟังจนจบก่อนให้ผ่าน',
  });

/** Records the team's own look at a post's files (ADR 0054). */
export async function reviewContentMedia(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
  form: FormData,
): Promise<Outcome> {
  const target = z.tuple([id, id, id]).safeParse([rawTenantId, rawBrandId, rawItemId]);
  if (!target.success) {
    return { state: { status: 'error', message: 'ไม่พบโพสต์นี้ กรุณารีเฟรชหน้าแล้วลองใหม่' } };
  }
  const [tenantId, brandId, itemId] = target.data;
  const heard = field(form, 'heard') === 'yes';
  const hasSound = field(form, 'hasSound') === 'yes';
  const input = reviewForm.safeParse({
    verdict: field(form, 'verdict'),
    fix: field(form, 'fix'),
    heard,
    hasSound,
  });
  if (!input.success) return { state: invalidForm(input.error) };
  const passed = input.data.verdict === 'pass';
  const state = await attemptMedia(
    async () => {
      await api.contentMedia.recordReview(tenantId, brandId, itemId, {
        sound: hasSound ? (heard ? 'good' : 'not_heard') : 'none',
        fixes: passed ? [] : [input.data.fix],
      });
    },
    passed ? 'สื่อผ่านแล้ว ส่งโพสต์ให้อนุมัติได้' : 'บันทึกสิ่งที่ต้องแก้แล้ว',
  );
  return { state, revalidate: `${contentPath(tenantId, brandId)}/${itemId}` };
}
