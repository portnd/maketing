import 'server-only';
import { NextResponse } from 'next/server';
import type { FlowResult } from './flows';

/** Applies a {@link FlowResult} to a Next.js response. Never cached: it carries cookies. */
export function respond(result: FlowResult): NextResponse {
  const response = NextResponse.redirect(result.location, result.status);
  for (const { spec, value } of result.setCookies) {
    response.cookies.set(spec.name, value, spec.options);
  }
  for (const spec of result.clearCookies) {
    response.cookies.set(spec.name, '', { ...spec.options, maxAge: 0 });
  }
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
