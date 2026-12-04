import { NextResponse, type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

/** The dossier export moved to the brand research tab (ADR 0046); old links land there. */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }> },
): Promise<NextResponse> {
  const { tenantId, brandId } = await params;
  const target = new URL(
    `/t/${tenantId}/brands/${brandId}/research/dossier/export`,
    request.nextUrl.origin,
  );
  target.search = request.nextUrl.search;
  return NextResponse.redirect(target, 308);
}
