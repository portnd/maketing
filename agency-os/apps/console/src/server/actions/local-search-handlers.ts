import type { ApiClient } from '../api/client';
import { attempt, invalidForm, type FormState } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';
import {
  parseDecisionForm,
  parseFactCheckForm,
  parseImportForm,
  parseLocationForm,
  parseRatingForm,
  parseReplyForm,
  parseRequestEditForm,
  parseRequestForm,
  parseResolutionForm,
} from './local-search-inputs';

/**
 * The work behind Local Search's Server Actions (ADR 0050), free of Next.js so it is tested
 * directly. Every input, ids included, is validated: a Server Action is a public POST endpoint.
 * Nothing here posts on Google or sends a message: replies and requests are approved here and
 * then posted or sent by a person, who marks them done.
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

export function localPath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/local`;
}

/** Validates the ids, runs the call and refreshes the tab. */
async function run(
  rawIds: readonly unknown[],
  work: (checked: readonly string[]) => Promise<FormState>,
): Promise<Outcome> {
  const checked = ids(...rawIds);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  return { state: await work(checked), revalidate: localPath(tenantId, brandId) };
}

/** Records a Google Business Profile listing. */
export function recordLocation(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    const input = parseLocationForm(form);
    if (!input.success) return invalidForm(input.error);
    return attempt(async () => {
      await api.localSearch.recordLocation(tenantId, brandId, input.data);
    }, `บันทึกโปรไฟล์ "${input.data.name}" แล้ว`);
  });
}

/** Replaces a listing's details (verified and manager access feed readiness). */
export function updateLocation(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawLocationId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawLocationId],
    async ([tenantId = '', brandId = '', locationId = '']) => {
      const input = parseLocationForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.updateLocation(tenantId, brandId, locationId, input.data);
      }, 'บันทึกการแก้ไขโปรไฟล์แล้ว');
    },
  );
}

/** Records a listing's rating and review count on a day. */
export function recordRating(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    const input = parseRatingForm(form);
    if (!input.success) return invalidForm(input.error);
    const { locationId, ...snapshot } = input.data;
    return attempt(async () => {
      await api.localSearch.recordRating(tenantId, brandId, locationId, snapshot);
    }, 'บันทึกคะแนนรีวิวแล้ว');
  });
}

/** Imports the brand's own reviews from a CSV export and says what came in. */
export function importReviews(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    const input = parseImportForm(form);
    if (!input.success) return invalidForm(input.error);
    let message = '';
    const state = await attempt(async () => {
      const result = await api.localSearch.importReviews(
        tenantId,
        brandId,
        input.data.locationId,
        input.data.csv,
      );
      message =
        `นำเข้า ${String(result.imported)} จาก ${String(result.received)} รีวิว ` +
        `(ซ้ำ ${String(result.duplicates)}) · รีวิว 1–3 ดาวส่งต่อทีมทันที ${String(result.escalated)} รายการ`;
    }, '');
    return state.status === 'success' ? { status: 'success', message } : state;
  });
}

/** Records that a negative review was handled offline. */
export function resolveEscalation(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawReviewId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawReviewId],
    async ([tenantId = '', brandId = '', reviewId = '']) => {
      const input = parseResolutionForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.resolveEscalation(tenantId, brandId, reviewId, input.data.note);
      }, 'บันทึกว่าดูแลรีวิวนี้แล้ว');
    },
  );
}

/** Drafts an owner reply to a review (the API checks the reply rules). */
export function draftReply(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawReviewId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawReviewId],
    async ([tenantId = '', brandId = '', reviewId = '']) => {
      const input = parseReplyForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.draftReply(tenantId, brandId, reviewId, input.data.body);
      }, 'บันทึกร่างคำตอบแล้ว ส่งขออนุมัติได้เลย');
    },
  );
}

/** Rewrites a draft reply. */
export function updateReply(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawReplyId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawReplyId],
    async ([tenantId = '', brandId = '', replyId = '']) => {
      const input = parseReplyForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.updateReply(tenantId, brandId, replyId, input.data.body);
      }, 'บันทึกการแก้ไขคำตอบแล้ว');
    },
  );
}

/** One-button steps on a reply or a request: submit, mark posted, mark sent. */
export type ItemStep = 'submitReply' | 'markReplyPosted' | 'submitRequest' | 'markRequestSent';

const STEP_MESSAGES: Readonly<Record<ItemStep, string>> = {
  submitReply: 'ส่งคำตอบขออนุมัติแล้ว',
  markReplyPosted: 'บันทึกว่าโพสต์คำตอบบน Google แล้ว',
  submitRequest: 'ส่งคำขอรีวิวขออนุมัติแล้ว',
  markRequestSent: 'บันทึกว่าส่งคำขอรีวิวแล้ว',
};

export function itemStep(
  api: ApiClient,
  step: ItemStep,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawItemId],
    async ([tenantId = '', brandId = '', itemId = '']) =>
      attempt(async () => {
        await api.localSearch[step](tenantId, brandId, itemId);
      }, STEP_MESSAGES[step]),
  );
}

/** Approves or rejects a pending reply or request (rejecting needs a reason). */
export function decideItem(
  api: ApiClient,
  item: 'reply' | 'request',
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawItemId],
    async ([tenantId = '', brandId = '', itemId = '']) => {
      const input = parseDecisionForm(form);
      if (!input.success) return invalidForm(input.error);
      const { decision, note } = input.data;
      return attempt(
        async () => {
          if (item === 'reply') {
            await api.localSearch.decideReply(tenantId, brandId, itemId, decision, note);
          } else {
            await api.localSearch.decideRequest(tenantId, brandId, itemId, decision, note);
          }
        },
        decision === 'approve'
          ? item === 'reply'
            ? 'อนุมัติแล้ว โพสต์คำตอบบน Google แล้วกลับมากดบันทึกว่าโพสต์แล้ว'
            : 'อนุมัติแล้ว ส่งข้อความด้วยตัวเองแล้วกลับมากดบันทึกว่าส่งแล้ว'
          : 'บันทึกว่าไม่อนุมัติแล้ว',
      );
    },
  );
}

/** Asks a contact for a review (a draft; approved and sent by people). */
export function createRequest(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    const input = parseRequestForm(form);
    if (!input.success) return invalidForm(input.error);
    return attempt(async () => {
      await api.localSearch.createRequest(tenantId, brandId, input.data);
    }, 'สร้างร่างคำขอรีวิวแล้ว');
  });
}

/** Edits a draft request's channel and words. */
export function updateRequest(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawRequestId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawRequestId],
    async ([tenantId = '', brandId = '', requestId = '']) => {
      const input = parseRequestEditForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.updateRequest(tenantId, brandId, requestId, input.data);
      }, 'บันทึกข้อความคำขอรีวิวแล้ว');
    },
  );
}

/** Sends one page idea per searched-for service area to the Content Engine. */
export function generateAreaPages(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    let message = '';
    const state = await attempt(async () => {
      const result = await api.localSearch.generateAreaPages(tenantId, brandId);
      message = `ส่งไอเดียหน้าพื้นที่เข้าคอนเทนต์ ${String(result.created.length)} หน้า · ข้าม ${String(result.skipped.length)} พื้นที่`;
    }, '');
    return state.status === 'success' ? { status: 'success', message } : state;
  });
}

/** Records an AI answer checked against the approved Brand Profile. */
export function recordFactCheck(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run([rawTenantId, rawBrandId], async ([tenantId = '', brandId = '']) => {
    const input = parseFactCheckForm(form);
    if (!input.success) return invalidForm(input.error);
    return attempt(
      async () => {
        await api.localSearch.recordFactCheck(tenantId, brandId, input.data);
      },
      input.data.verdict === 'accurate' ? 'บันทึกว่าคำตอบถูกต้องแล้ว' : 'บันทึกคำตอบที่ต้องแก้แล้ว',
    );
  });
}

/** Records that the source of a wrong AI answer was fixed. */
export function resolveFactCheck(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawFactCheckId: unknown,
  form: FormData,
): Promise<Outcome> {
  return run(
    [rawTenantId, rawBrandId, rawFactCheckId],
    async ([tenantId = '', brandId = '', factCheckId = '']) => {
      const input = parseResolutionForm(form);
      if (!input.success) return invalidForm(input.error);
      return attempt(async () => {
        await api.localSearch.resolveFactCheck(tenantId, brandId, factCheckId, input.data.note);
      }, 'บันทึกว่าแก้ที่ต้นทางแล้ว');
    },
  );
}
