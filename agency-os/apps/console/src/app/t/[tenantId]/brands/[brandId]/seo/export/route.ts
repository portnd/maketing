import { NextResponse, type NextRequest } from 'next/server';
import { ApiProblem } from '../../../../../../../server/api/problem';
import { pageTwoCsv, pageTwoFileName } from '../../../../../../../server/seo/page-two-csv';
import { parseReportPeriod } from '../../../../../../../server/seo/period';
import { requireApi } from '../../../../../../../server/request';

export const dynamic = 'force-dynamic';

/**
 * The page-two report as a CSV download. Read-only, so GET; the session cookie decides what the
 * user may see, exactly as on the page.
 */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<NextResponse> {
  const { tenantId, brandId } = await params;
  const days = parseReportPeriod(request.nextUrl.searchParams.get('days') ?? undefined);
  const api = await requireApi(`/t/${tenantId}/brands/${brandId}/seo?days=${String(days)}`);
  try {
    const report = await api.pageTwoKeywords(tenantId, brandId, days);
    return new NextResponse(pageTwoCsv(report), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${pageTwoFileName(report)}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // 401: the API no longer accepts the session's token (it was revoked); 403/404: not this
    // user's brand. No redirect here: the report page signs the user in again when they return.
    if (error instanceof ApiProblem && [401, 403, 404].includes(error.status)) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
