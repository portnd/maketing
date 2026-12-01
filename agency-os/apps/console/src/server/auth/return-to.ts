const MAX_LENGTH = 2048;
const FALLBACK = '/';

/**
 * A path the console may send the browser to after sign-in. Anything that could leave the origin
 * (`//host`, `/\host`, a scheme, control characters) falls back to the home page, so the login
 * flow cannot be used as an open redirect.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length === 0 || value.length > MAX_LENGTH) {
    return FALLBACK;
  }
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return FALLBACK;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return FALLBACK;
  // Resolve against a dummy origin: the result must stay on it and keep the same path.
  const resolved = new URL(value, 'https://console.invalid');
  if (resolved.origin !== 'https://console.invalid') return FALLBACK;
  if (resolved.pathname.startsWith('/auth/')) return FALLBACK;
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}
