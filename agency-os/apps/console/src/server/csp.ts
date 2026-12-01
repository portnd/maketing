export interface CspOptions {
  /** A fresh, unguessable value per response. */
  readonly nonce: string;
  /** React's development build needs eval for its error overlay. */
  readonly development: boolean;
  /** The console's own origin is https: upgrade any stray http subresource. */
  readonly secureOrigin: boolean;
  /**
   * The identity provider's origin. Sign-out is a form POST that redirects there, and browsers
   * apply `form-action` to that redirect too.
   */
  readonly identityProviderOrigin: string | undefined;
}

/**
 * The console's Content-Security-Policy (ADR 0027 §5): scripts only with this response's nonce
 * (`strict-dynamic` lets them load their own chunks), no plugins, no framing, no foreign forms.
 */
export function contentSecurityPolicy(options: CspOptions): string {
  const formTargets = [
    "'self'",
    ...(options.identityProviderOrigin === undefined ? [] : [options.identityProviderOrigin]),
  ];
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${options.development ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${options.nonce}'`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formTargets.join(' ')}`,
    "frame-ancestors 'none'",
    ...(options.secureOrigin ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

/** The origin of a URL from configuration, or undefined when it is missing or malformed. */
export function originOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}
