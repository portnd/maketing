import { isSecureOrigin, type ConsoleConfig } from '../config';
import { LOGIN_STATE_TTL_SECONDS } from './login-state';

export interface CookieOptions {
  readonly httpOnly: true;
  readonly secure: boolean;
  readonly sameSite: 'lax';
  readonly path: string;
  /** Seconds; omitted for a browser-session cookie. */
  readonly maxAge?: number;
}

export interface CookieSpec {
  readonly name: string;
  readonly options: CookieOptions;
}

type OriginConfig = Pick<ConsoleConfig, 'APP_URL'>;

/**
 * The session cookie: opaque id, HttpOnly, SameSite=Lax. On https it uses the `__Host-` prefix,
 * which the browser accepts only with Secure, Path=/ and no Domain, so no subdomain can set or
 * read it. It lives as long as the browser session; the server enforces the real lifetimes.
 */
export function sessionCookie(config: OriginConfig): CookieSpec {
  const secure = isSecureOrigin(config);
  return {
    name: secure ? '__Host-aos_session' : 'aos_session',
    options: { httpOnly: true, secure, sameSite: 'lax', path: '/' },
  };
}

/**
 * The sealed login state, sent only to the callback path and only for the length of a sign-in.
 * SameSite=Lax still lets it ride on Keycloak's top-level redirect back to the console.
 */
export function loginCookie(config: OriginConfig): CookieSpec {
  const secure = isSecureOrigin(config);
  return {
    name: secure ? '__Secure-aos_login' : 'aos_login',
    options: {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/auth/callback',
      maxAge: LOGIN_STATE_TTL_SECONDS,
    },
  };
}
