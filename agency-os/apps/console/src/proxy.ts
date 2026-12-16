import { readProcessEnvironment } from '@agency-os/config';
import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, originOf } from './server/csp';
import { REQUESTED_PATH_HEADER } from './server/requested-path';

// Read once per process; pages validate the full configuration themselves.
const environment = readProcessEnvironment();
const identityProviderOrigin = originOf(environment['OIDC_ISSUER']);
const secureOrigin = originOf(environment['APP_URL'])?.startsWith('https://') ?? true;
const development = environment['NODE_ENV'] === 'development';

/**
 * Per request: a strict Content-Security-Policy with a fresh nonce (Next.js reads it from the
 * request's CSP header and puts it on its own scripts), and the path the user asked for.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const policy = contentSecurityPolicy({
    nonce,
    development,
    secureOrigin,
    identityProviderOrigin,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  // The page the user asked for, so sign-in can return to it (layouts do not know the full
  // path). Always overwritten here, never trusted from the client; the login flow validates it.
  requestHeaders.set(REQUESTED_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    {
      // content-media: Next.js buffers (and cuts off) a body that passes through a proxy, and
      // those routes set their own policy.
      source: '/((?!_next/static|_next/image|favicon.ico|content-media/).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
