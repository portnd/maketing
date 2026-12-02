import { NextResponse, type NextRequest } from 'next/server';
import { ApiProblem } from '../../../../../../../../../server/api/problem';
import { csvDownloadHeaders } from '../../../../../../../../../server/csv';
import { portalBrandPath } from '../../../../../../../../../server/portal/access';
import {
  weeklySummaryCsv,
  weeklySummaryFileName,
} from '../../../../../../../../../server/portal/report-csv';
import { reportsView } from '../../../../../../../../../server/reports/view';
import { requireApi } from '../../../../../../../../../server/request';

export const dynamic = 'force-dynamic';

/**
 * The weekly summary as a CSV download (ADR 0039). Read-only, so GET; the session decides what
 * the user may see and the API authorizes the read (analytics.read), exactly as on the page.
 */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<NextResponse> {
  const { tenantId, brandId } = await params;
  const { weekStart } = reportsView(
    { week: request.nextUrl.searchParams.get('week') ?? undefined },
    new Date(),
  );
  const api = await requireApi(portalBrandPath(tenantId, brandId, '/reports'));
  try {
    const summary = await api.weeklySummary(tenantId, brandId, weekStart);
    return new NextResponse(weeklySummaryCsv(summary), {
      headers: csvDownloadHeaders(weeklySummaryFileName(summary)),
    });
  } catch (error) {
    // 401: the API no longer accepts the session's token; 403/404: not this user's brand.
    if (error instanceof ApiProblem && [401, 403, 404].includes(error.status)) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
