import { NextResponse, type NextRequest } from 'next/server';
import { ApiProblem } from '../../../../../../../../../server/api/problem';
import { csvDownloadHeaders } from '../../../../../../../../../server/csv';
import { portalBrandPath } from '../../../../../../../../../server/portal/access';
import {
  marketingDailyCsv,
  marketingDailyFileName,
} from '../../../../../../../../../server/portal/report-csv';
import { dailyRange } from '../../../../../../../../../server/portal/view';
import { requireApi } from '../../../../../../../../../server/request';

export const dynamic = 'force-dynamic';

/**
 * Search Console and GA4 totals per day for a date range, as a CSV download (ADR 0039). The range
 * is bounded before the API sees it (at most 366 days, ending by today); the API checks it again
 * and authorizes the read (analytics.read).
 */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<NextResponse> {
  const { tenantId, brandId } = await params;
  const query = request.nextUrl.searchParams;
  const range = dailyRange(
    { from: query.get('from') ?? undefined, to: query.get('to') ?? undefined },
    new Date(),
  );
  const api = await requireApi(portalBrandPath(tenantId, brandId, '/reports'));
  try {
    const days = await api.marketingDaily(tenantId, brandId, range.from, range.to);
    return new NextResponse(marketingDailyCsv(days), {
      headers: csvDownloadHeaders(marketingDailyFileName(range)),
    });
  } catch (error) {
    // 401: the API no longer accepts the session's token; 403/404: not this user's brand.
    if (error instanceof ApiProblem && [401, 403, 404].includes(error.status)) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
