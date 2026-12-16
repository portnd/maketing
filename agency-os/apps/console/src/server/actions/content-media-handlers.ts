import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import { mediaProblemMessage } from '../content/media-messages';
import { contentPath } from './content-handlers';
import { attempt } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';

const request = z.tuple([id, id, id, z.array(id).max(10)]);

/** Sets a post's files in order (ADR 0053). The API checks the status, the format and the brand. */
export async function setContentMedia(
  api: ApiClient,
  ...raw: readonly unknown[]
): Promise<Outcome> {
  const input = request.safeParse(raw);
  if (!input.success) {
    return { state: { status: 'error', message: 'ใส่ได้ไม่เกิน 10 ไฟล์ กรุณารีเฟรชหน้าแล้วลองใหม่' } };
  }
  const [tenantId, brandId, itemId, assetIds] = input.data;
  const revalidate = `${contentPath(tenantId, brandId)}/${itemId}`;
  let refusal: string | undefined;
  const state = await attempt(async () => {
    try {
      await api.contentMedia.setItemMedia(tenantId, brandId, itemId, assetIds);
    } catch (error) {
      if (error instanceof ApiProblem) refusal = mediaProblemMessage(error);
      throw error;
    }
  }, 'บันทึกสื่อของโพสต์แล้ว');
  return {
    state: refusal === undefined ? state : { status: 'error', message: refusal },
    revalidate,
  };
}
