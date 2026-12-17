import type { NextRequest } from 'next/server';
import { serveArchive } from '../../../../../../../server/content/media-routes';
import { optionalApi } from '../../../../../../../server/request';

export const dynamic = 'force-dynamic';

/** An approved set as one ZIP, for the ops console and the client portal (ADR 0055). */
export async function GET(
  _request: NextRequest,
  {
    params,
  }: {
    readonly params: Promise<{
      readonly tenantId: string;
      readonly brandId: string;
      readonly itemId: string;
    }>;
  },
): Promise<Response> {
  return serveArchive(await optionalApi(), await params);
}
