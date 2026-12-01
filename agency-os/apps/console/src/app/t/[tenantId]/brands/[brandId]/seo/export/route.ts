import { NextResponse, type NextRequest } from 'next/server';
import { ApiProblem } from '../../../../../../../server/api/problem';
import { pageTwoCsv, pageTwoFileName } from '../../../../../../../server/reports/page-two-csv';
import { parseReportPeriod } from '../../../../../../../server/reports/period';
import { requireApi, runtime } from '../../../../../../../server/request';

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
  const page = `/t/${tenantId}/brands/${brandId}/seo?days=${String(days)}`;
  const api = await requireApi(page);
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
    // The API no longer accepts the token: sign in again, then land on the report page.
    if (error instanceof ApiProblem && error.status === 401) {
      return NextResponse.redirect(
        new URL(`/auth/login?returnTo=${encodeURIComponent(page)}`, runtime().config.APP_URL),
      );
    }
    if (error instanceof ApiProblem && (error.status === 404 || error.status === 403)) {
      return new NextResponse(null, { status: error.status });
    }
    throw error;
  }
}
