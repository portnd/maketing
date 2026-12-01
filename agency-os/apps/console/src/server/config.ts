import { positiveInteger, Secret, secretString, secretUrl, url } from '@agency-os/config';
import { z } from 'zod';

/** 32 random bytes, base64url-encoded (43 characters): the login-state encryption key. */
const base64Url32Bytes = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'must be 32 random bytes, base64url-encoded (43 characters)')
  .transform((value) => new Secret(value));

/**
 * The console's configuration (ADR 0027). Next.js always runs a built app with
 * NODE_ENV=production, so strictness here keys off the public origin instead: an https console
 * must talk to an https identity provider and keep its session store behind a password.
 */
export const consoleConfigSchema = z
  .object({
    /** The console's public origin, e.g. https://app.agency.how.co.th. */
    APP_URL: url(['https:', 'http:']),
    /** Exact issuer of the realm, e.g. https://login.agency.how.co.th/realms/agency-os. */
    OIDC_ISSUER: url(['https:', 'http:']),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_CLIENT_SECRET: secretString,
    /** The API's internal base URL; the browser never calls it. */
    API_URL: url(['https:', 'http:']),
    VALKEY_URL: secretUrl(['redis:', 'rediss:']),
    LOGIN_STATE_KEY: base64Url32Bytes,
    /**
     * The agency's Google service account (ADR 0028 §3). Shown to people connecting Search
     * Console, who must add it as a user of the property. Not a secret.
     */
    GOOGLE_SERVICE_ACCOUNT_EMAIL: z.email().optional(),
    SESSION_IDLE_SECONDS: positiveInteger.prefault('1800'),
    SESSION_ABSOLUTE_SECONDS: positiveInteger.prefault('36000'),
  })
  .superRefine((config, context) => {
    if (config.SESSION_IDLE_SECONDS > config.SESSION_ABSOLUTE_SECONDS) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_IDLE_SECONDS'],
        message: 'must not exceed SESSION_ABSOLUTE_SECONDS',
      });
    }
    if (config.APP_URL.protocol !== 'https:') return;
    if (config.OIDC_ISSUER.protocol !== 'https:') {
      context.addIssue({
        code: 'custom',
        path: ['OIDC_ISSUER'],
        message: 'must use https when APP_URL does',
      });
    }
    if (config.VALKEY_URL.reveal().password === '') {
      context.addIssue({
        code: 'custom',
        path: ['VALKEY_URL'],
        message: 'must carry credentials when APP_URL uses https',
      });
    }
  });

export type ConsoleConfig = z.output<typeof consoleConfigSchema>;

/** Where Keycloak sends the browser back after sign-in. */
export function callbackUrl(config: Pick<ConsoleConfig, 'APP_URL'>): URL {
  return new URL('/auth/callback', config.APP_URL);
}

/** Whether cookies must carry `Secure` (and may use the `__Host-` prefix). */
export function isSecureOrigin(config: Pick<ConsoleConfig, 'APP_URL'>): boolean {
  return config.APP_URL.protocol === 'https:';
}
