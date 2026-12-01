import type { NextRequest, NextResponse } from 'next/server';
import { loginCookie, sessionCookie } from '../../../server/auth/cookies';
import { completeLogin } from '../../../server/auth/flows';
import { respond } from '../../../server/auth/respond';
import { runtime } from '../../../server/request';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const rt = runtime();
  return respond(
    await completeLogin(rt, {
      search: request.nextUrl.searchParams,
      loginCookieValue: request.cookies.get(loginCookie(rt.config).name)?.value,
      currentSessionId: request.cookies.get(sessionCookie(rt.config).name)?.value,
    }),
  );
}
