import { z } from 'zod';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import { mediaProblemMessage } from './media-messages';

/**
 * The work behind the media route handlers (ADR 0053), free of Next.js: the browser never talks
 * to the API, so files pass through the console as streams, never held in memory.
 */

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const uuid = z.uuid();
const origins = z.enum(['real', 'design', 'ai_generated']);

const refuse = (status: number, message: string) =>
  Response.json({ message }, { status, headers: NO_STORE });

const PASSED_ON = ['content-type', 'content-length', 'content-range', 'accept-ranges'] as const;

/**
 * Lets go of an answer that is not passed on, without waiting: Next.js tees what fetch returns,
 * and a cancelled branch of a tee only settles once the other branch is read, which nobody does.
 * Waiting for it held the browser's request open, and a page of broken files froze the console.
 */
const drop = (answer: Response) => {
  answer.body?.cancel().catch(() => undefined);
};

/** Serves one file to a signed-in user; the API decides whether they may read it. */
export async function serveMedia(
  api: ApiClient | undefined,
  ids: { readonly tenantId: string; readonly brandId: string; readonly assetId: string },
  range: string | null,
): Promise<Response> {
  if (!api) return new Response(null, { status: 401, headers: NO_STORE });
  if (![ids.tenantId, ids.brandId, ids.assetId].every((id) => uuid.safeParse(id).success)) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
  const answer = await api.contentMedia.open(
    ids.tenantId,
    ids.brandId,
    ids.assetId,
    range ?? undefined,
  );
  if (!answer.ok && answer.status !== 416) {
    drop(answer);
    const status = [401, 403, 404].includes(answer.status) ? answer.status : 502;
    return new Response(null, { status, headers: NO_STORE });
  }
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': answer.ok ? 'private, max-age=3600, immutable' : 'no-store',
    // A file opened on its own is only ever a picture or a clip, never a page with scripts.
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  for (const name of PASSED_ON) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(answer.body, { status: answer.status, headers });
}

/** Passes on the ZIP of an approved set (ADR 0055); the API decides who may have it, and when. */
export async function serveArchive(
  api: ApiClient | undefined,
  ids: { readonly tenantId: string; readonly brandId: string; readonly itemId: string },
): Promise<Response> {
  if (!api) return new Response(null, { status: 401, headers: NO_STORE });
  if (![ids.tenantId, ids.brandId, ids.itemId].every((id) => uuid.safeParse(id).success)) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
  const answer = await api.contentMedia.archive(ids.tenantId, ids.brandId, ids.itemId);
  if (!answer.ok) {
    drop(answer);
    const status = [401, 403, 404, 409].includes(answer.status) ? answer.status : 502;
    return new Response(null, { status, headers: NO_STORE });
  }
  const headers = new Headers({ ...NO_STORE, 'Content-Type': 'application/zip' });
  for (const name of ['content-length', 'content-disposition']) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(answer.body, { status: 200, headers });
}

/**
 * Takes one file from our own page and streams it to the library. Server Actions buffer their
 * body, so this is a route; like Next.js does for them, it refuses a POST from another origin.
 */
export async function receiveMedia(
  api: ApiClient | undefined,
  ids: { readonly tenantId: string; readonly brandId: string },
  request: Request,
  appOrigin: string,
): Promise<Response> {
  if (request.headers.get('origin') !== appOrigin) return refuse(403, 'คำขอไม่ได้มาจากหน้านี้');
  if (!api) return refuse(401, 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  const origin = origins.safeParse(new URL(request.url).searchParams.get('origin'));
  const known = [ids.tenantId, ids.brandId].every((id) => uuid.safeParse(id).success);
  if (!known || !origin.success || request.body === null) {
    return refuse(400, 'ข้อมูลที่ส่งไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่');
  }
  try {
    const file = await api.contentMedia.upload(
      ids.tenantId,
      ids.brandId,
      origin.data,
      request.body,
    );
    return Response.json({ id: file.id }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof ApiProblem) {
      return refuse(
        error.status >= 500 ? 502 : error.status,
        error.code === 'VALIDATION_FAILED'
          ? 'ใช้ไฟล์นี้ไม่ได้ รองรับรูป JPG หรือ PNG ไม่เกิน 8 MB และวิดีโอ MP4 หรือ MOV ไม่เกิน 200 MB'
          : mediaProblemMessage(error),
      );
    }
    return refuse(502, 'ส่งไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  }
}
