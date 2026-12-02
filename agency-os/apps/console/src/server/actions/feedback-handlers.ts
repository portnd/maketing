import type { ApiClient } from '../api/client';
import { attempt, invalidForm } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';
import { parseGapReviewForm, parseTopicForm, topicMove } from './feedback-inputs';

/**
 * The work behind the Feedback Loop's Server Actions (ADR 0038), free of Next.js so it is tested
 * directly. Every input, ids included, is validated: a Server Action is a public POST endpoint.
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

export function feedbackPath(tenantId: string, brandId: string, rest = ''): string {
  return `/t/${tenantId}/brands/${brandId}/feedback${rest}`;
}

/** Names a gap topic from a weekly group and puts the group's questions in it. */
export async function createTopic(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseTopicForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.feedback.createTopic(tenantId, brandId, input.data);
  }, `ตั้งเรื่อง "${input.data.name}" แล้ว`);
  return { state, revalidate: feedbackPath(tenantId, brandId) };
}

/** Dismisses an open topic or reopens a dismissed one. */
export async function moveTopic(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawTopicId: unknown,
  rawMove: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawTopicId);
  const move = topicMove.safeParse(rawMove);
  if (checked === undefined || !move.success) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', topicId = ''] = checked;
  const state = await attempt(
    async () => {
      await api.feedback.moveTopic(tenantId, brandId, topicId, move.data);
    },
    move.data === 'dismiss' ? 'ปิดเรื่องนี้แล้ว' : 'เปิดเรื่องนี้อีกครั้งแล้ว',
  );
  return { state, revalidate: feedbackPath(tenantId, brandId) };
}

/** Approves a gap document (it enters Brand Brain) or sends it back with what to change. */
export async function reviewGapDocument(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawDocumentId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawDocumentId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', documentId = ''] = checked;
  const input = parseGapReviewForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.feedback.decideDocument(
        tenantId,
        brandId,
        documentId,
        input.data.decision,
        input.data.comment,
      );
    },
    input.data.decision === 'approve' ? 'อนุมัติแล้ว เอกสารเข้า Brand Brain แล้ว' : 'ส่งกลับให้แก้ไขแล้ว',
  );
  return { state, revalidate: feedbackPath(tenantId, brandId, `/documents/${documentId}`) };
}
