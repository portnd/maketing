import type { NextRequest } from 'next/server';
import { serveMedia } from '../../../../../server/content/media-routes';
import { optionalApi } from '../../../../../server/request';

export const dynamic = 'force-dynamic';

/** One media file for the ops console and the client portal (ADR 0053). */
export async function GET(
  request: NextRequest,
  {
    params,
  }: {
    readonly params: Promise<{
      readonly tenantId: string;
      readonly brandId: string;
      readonly assetId: string;
    }>;
  },
): Promise<Response> {
  return serveMedia(await optionalApi(), await params, request.headers.get('range'));
}
