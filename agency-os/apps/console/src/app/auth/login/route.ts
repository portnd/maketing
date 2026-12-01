import type { NextRequest, NextResponse } from 'next/server';
import { beginLogin } from '../../../server/auth/flows';
import { respond } from '../../../server/auth/respond';
import { runtime } from '../../../server/request';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  return respond(await beginLogin(runtime(), request.nextUrl.searchParams.get('returnTo')));
}
