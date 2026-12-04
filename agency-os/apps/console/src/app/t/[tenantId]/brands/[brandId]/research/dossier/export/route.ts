import { NextResponse, type NextRequest } from 'next/server';
import { ApiProblem } from '../../../../../../../../server/api/problem';
import { csvDownloadHeaders } from '../../../../../../../../server/csv';
import {
  dossierCsv,
  dossierFileName,
  dossierMarkdown,
} from '../../../../../../../../server/launch/dossier-export';
import { requireApi } from '../../../../../../../../server/request';

export const dynamic = 'force-dynamic';

/**
 * The Research Dossier as a download: `?format=md` (default) or `?format=csv`. Read-only, so
 * GET; the session cookie decides what the user may see, exactly as on the page.
 */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<NextResponse> {
  const { tenantId, brandId } = await params;
  const format = request.nextUrl.searchParams.get('format') === 'csv' ? 'csv' : 'md';
  const api = await requireApi(`/t/${tenantId}/brands/${brandId}/launch/dossier`);
  try {
    const dossier = await api.launch.dossier(tenantId, brandId);
    const fileName = dossierFileName(dossier, format);
    if (format === 'csv') {
      return new NextResponse(dossierCsv(dossier), { headers: csvDownloadHeaders(fileName) });
    }
    return new NextResponse(dossierMarkdown(dossier), {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // 401: the API no longer accepts the session's token; 403/404: not this user's brand or no
    // launch yet. No redirect: the launch page signs the user in again when they return.
    if (error instanceof ApiProblem && [401, 403, 404].includes(error.status)) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
