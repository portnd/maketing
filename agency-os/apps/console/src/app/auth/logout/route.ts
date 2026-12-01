import type { NextRequest, NextResponse } from 'next/server';
import { sessionCookie } from '../../../server/auth/cookies';
import { logout } from '../../../server/auth/flows';
import { respond } from '../../../server/auth/respond';
import { runtime } from '../../../server/request';

export const dynamic = 'force-dynamic';

/**
 * POST only, so a link or image on another site cannot sign the user out. The browser sends the
 * Lax session cookie on a top-level POST form from our own pages only; a cross-site POST arrives
 * without it and simply ends nothing.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const rt = runtime();
  return respond(await logout(rt, request.cookies.get(sessionCookie(rt.config).name)?.value));
}
