import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { contentPath } from './content-handlers';
import { ORDER_STYLES } from './content-inputs';
import { attempt, type FormState } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

/**
 * Asking Claude for ideas and for pieces (ADR 0058). Pressing a button only writes an order: Claude
 * on the agency's computer looks at the queue by itself, and its work comes back to this console.
 */

const STALE: Outcome = { state: { status: 'error', message: 'กรุณารีเฟรชหน้าแล้วลองใหม่' } };
const brandInput = z.tuple([id, id]);
const itemInput = z.tuple([id, id, id]);
/** As many as one round of ideas holds (modules/content). */
const ideaIds = z.array(id).min(1).max(48);
/** Missing on a page from before styles: the API then makes the piece in its default. */
const style = z.enum(ORDER_STYLES).optional();

const newPath = (tenantId: string, brandId: string) => `${contentPath(tenantId, brandId)}/new`;

export async function askForIdeas(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = brandInput.safeParse(raw);
  if (!input.success) return STALE;
  const state = await attempt(
    () => api.contentProduction.askForIdeas(...input.data),
    'ส่งให้ Claude แล้ว',
  );
  return { state, revalidate: newPath(...input.data) };
}

export async function cancelIdeas(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = brandInput.safeParse(raw);
  if (!input.success) return STALE;
  const state = await attempt(() => api.contentProduction.cancelIdeas(...input.data), 'ยกเลิกแล้ว');
  return { state, revalidate: newPath(...input.data) };
}

/** The picked ideas become pieces in the queue; the page then shows the work that is under way. */
export async function orderIdeas(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const input = brandInput.safeParse([rawTenantId, rawBrandId]);
  if (!input.success) return STALE;
  const picked = ideaIds.safeParse(form.getAll('ideaIds'));
  if (!picked.success) {
    const state: FormState = { status: 'error', message: 'เลือกคอนเทนต์อย่างน้อยหนึ่งชิ้น' };
    return { state };
  }
  const styled = style.safeParse(form.get('style') ?? undefined);
  if (!styled.success) {
    const state: FormState = { status: 'error', message: 'เลือกสไตล์จากรายการ' };
    return { state };
  }
  const state = await attempt(
    () => api.contentProduction.orderIdeas(...input.data, picked.data, styled.data),
    'ส่งให้ Claude ทำแล้ว',
  );
  return state.status === 'success'
    ? { state, redirectTo: `${contentPath(...input.data)}?stage=making` }
    : { state };
}

export async function orderPiece(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = itemInput.safeParse(raw);
  if (!input.success) return STALE;
  const [tenantId, brandId, itemId] = input.data;
  const state = await attempt(
    () => api.contentProduction.order(tenantId, brandId, itemId),
    'ส่งให้ Claude แล้ว',
  );
  return { state, revalidate: `${contentPath(tenantId, brandId)}/${itemId}` };
}

export async function cancelPiece(api: ApiClient, ...raw: readonly unknown[]): Promise<Outcome> {
  const input = itemInput.safeParse(raw);
  if (!input.success) return STALE;
  const [tenantId, brandId, itemId] = input.data;
  const state = await attempt(
    () => api.contentProduction.cancel(tenantId, brandId, itemId),
    'ยกเลิกแล้ว',
  );
  return { state, revalidate: `${contentPath(tenantId, brandId)}/${itemId}` };
}
