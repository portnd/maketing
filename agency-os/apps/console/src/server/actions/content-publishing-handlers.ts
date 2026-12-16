import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import { publishingRefusal } from '../content/publishing-messages';
import { contentPath } from './content-handlers';
import { attempt, type FormState } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/** Connecting a brand's Page and answering for its posts (ADR 0053 §4). */

/** The form's state, plus the Pages to choose from when the token reaches several. */
export interface ConnectState {
  readonly state: FormState;
  readonly pages?: readonly { readonly id: string; readonly name: string }[];
}

const connectInput = z.tuple([
  id,
  id,
  z.string().trim().min(20).max(2_000),
  z
    .string()
    .regex(/^[0-9]{1,40}$/)
    .optional(),
]);
const switchInput = z.tuple([id, id, z.enum(['facebook', 'instagram']), z.boolean()]);
const itemInput = z.tuple([id, id, id]);

const STALE: FormState = { status: 'error', message: 'กรุณารีเฟรชหน้าแล้วลองใหม่' };

/** `attempt`, with this module's refusals in words. */
async function run(call: () => Promise<void>, success: string): Promise<FormState> {
  let refusal: string | undefined;
  const state = await attempt(async () => {
    try {
      await call();
    } catch (error) {
      if (error instanceof ApiProblem) refusal = publishingRefusal(error);
      throw error;
    }
  }, success);
  return refusal === undefined ? state : { status: 'error', message: refusal };
}

export async function connectChannels(
  api: ApiClient,
  ...raw: readonly unknown[]
): Promise<ConnectState & { readonly revalidate?: string }> {
  const input = connectInput.safeParse(raw);
  if (!input.success) {
    return { state: { status: 'error', message: 'โทเค็นไม่ครบ กรุณาคัดลอกมาทั้งหมด' } };
  }
  const [tenantId, brandId, token, pageId] = input.data;
  let pages: ConnectState['pages'];
  const state = await run(async () => {
    const answer = await api.contentPublishing.connect(tenantId, brandId, token, pageId);
    if (answer.outcome === 'choose_page') pages = answer.pages;
  }, 'เชื่อมเพจแล้ว');
  return pages === undefined
    ? { state, revalidate: `${contentPath(tenantId, brandId)}/channels` }
    : { state: { status: 'idle' }, pages };
}

export async function setAutoPost(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = switchInput.safeParse(raw);
  if (!input.success) return { state: STALE };
  const [tenantId, brandId, channel, on] = input.data;
  const state = await run(
    () => api.contentPublishing.setAutoPost(tenantId, brandId, channel, on),
    on ? 'เปิดโพสต์อัตโนมัติแล้ว' : 'ปิดโพสต์อัตโนมัติแล้ว',
  );
  return { state, revalidate: `${contentPath(tenantId, brandId)}/channels` };
}

export async function markNotPosted(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = itemInput.safeParse(raw);
  if (!input.success) return { state: STALE };
  const [tenantId, brandId, itemId] = input.data;
  const state = await run(
    () => api.contentPublishing.markNotPosted(tenantId, brandId, itemId),
    'บันทึกแล้ว ตั้งเวลาใหม่ได้เลย',
  );
  return { state, revalidate: `${contentPath(tenantId, brandId)}/${itemId}` };
}
