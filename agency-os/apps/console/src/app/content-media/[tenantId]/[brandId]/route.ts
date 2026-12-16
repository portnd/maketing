import type { NextRequest } from 'next/server';
import { receiveMedia } from '../../../../server/content/media-routes';
import { optionalApi, runtime } from '../../../../server/request';

export const dynamic = 'force-dynamic';

/** Uploads one media file (ADR 0053). Outside the proxy's matcher, which would buffer the body. */
export async function POST(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<Response> {
  return receiveMedia(await optionalApi(), await params, request, runtime().config.APP_URL.origin);
}
