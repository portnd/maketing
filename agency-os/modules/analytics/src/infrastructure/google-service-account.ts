import { Secret } from '@agency-os/config';
import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

/** Google's OAuth 2.0 token endpoint, fixed: never taken from the key file. */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const SCOPES = {
  searchConsole: 'https://www.googleapis.com/auth/webmasters.readonly',
  analytics: 'https://www.googleapis.com/auth/analytics.readonly',
} as const;

export interface ServiceAccountKey {
  readonly clientEmail: string;
  readonly privateKeyId: string | undefined;
  readonly privateKey: Secret;
}

const keyFileSchema = z.object({
  type: z.literal('service_account'),
  client_email: z.email(),
  private_key_id: z.string().min(1).optional(),
  private_key: z.string().startsWith('-----BEGIN PRIVATE KEY-----'),
});

/** Reads a service account key file (JSON). Errors never quote the file. */
export function parseServiceAccountKey(json: string): Result<ServiceAccountKey, AppError> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return err(new AppError('CONFIG_INVALID', 'The Google service account key is not JSON'));
  }
  const parsed = keyFileSchema.safeParse(raw);
  if (!parsed.success) {
    return err(
      new AppError(
        'CONFIG_INVALID',
        'The Google service account key is not a service account key file',
        {
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      ),
    );
  }
  return ok({
    clientEmail: parsed.data.client_email,
    privateKeyId: parsed.data.private_key_id,
    privateKey: new Secret(parsed.data.private_key),
  });
}

export interface TokenProvider {
  accessToken(): Promise<Result<Secret, AppError>>;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  token_type: z.literal('Bearer'),
});

/** Renew this long before expiry, so a request never carries a token that dies in flight. */
const EXPIRY_MARGIN_MS = 60_000;
const ASSERTION_LIFETIME_S = 3600;

export interface TokenProviderOptions {
  readonly key: ServiceAccountKey;
  readonly scopes: readonly string[];
  readonly clock: Clock;
  readonly fetch?: typeof fetch;
  readonly tokenUrl?: string;
  readonly timeoutMs?: number;
}

/**
 * Access tokens for a service account through the OAuth 2.0 JWT bearer grant (RFC 7523): an
 * RS256 assertion signed with the account's key is exchanged for a one-hour token, which is
 * reused until a minute before it expires.
 */
export function createGoogleTokenProvider(options: TokenProviderOptions): TokenProvider {
  const send = options.fetch ?? fetch;
  const tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
  let cached: { token: Secret; expiresAt: number } | undefined;

  async function assertion(): Promise<string> {
    const issuedAt = Math.floor(options.clock.now().getTime() / 1000);
    const key = await importPKCS8(options.key.privateKey.reveal(), 'RS256');
    return new SignJWT({ scope: options.scopes.join(' ') })
      .setProtectedHeader({
        alg: 'RS256',
        typ: 'JWT',
        ...(options.key.privateKeyId === undefined ? {} : { kid: options.key.privateKeyId }),
      })
      .setIssuer(options.key.clientEmail)
      .setAudience(tokenUrl)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + ASSERTION_LIFETIME_S)
      .sign(key);
  }

  return {
    async accessToken() {
      const now = options.clock.now().getTime();
      if (cached !== undefined && now < cached.expiresAt - EXPIRY_MARGIN_MS)
        return ok(cached.token);

      let signed: string;
      try {
        signed = await assertion();
      } catch {
        return err(new AppError('CONFIG_INVALID', 'The Google service account key cannot sign'));
      }

      let response: Response;
      try {
        response = await send(tokenUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: signed,
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
        });
      } catch (cause) {
        return err(
          new AppError('DEPENDENCY_UNAVAILABLE', 'Google sign-in is unreachable', { cause }),
        );
      }

      if (response.status === 429)
        return err(new AppError('RATE_LIMITED', 'Google sign-in is throttling'));
      if (response.status >= 500) {
        return err(
          new AppError(
            'DEPENDENCY_UNAVAILABLE',
            `Google sign-in failed (${String(response.status)})`,
          ),
        );
      }
      if (!response.ok) {
        // invalid_grant, invalid_scope…: our key or setup is wrong, retrying will not help.
        return err(
          new AppError(
            'CONFIG_INVALID',
            `Google rejected the service account (${String(response.status)})`,
          ),
        );
      }
      const body = tokenResponseSchema.safeParse(await response.json().catch(() => undefined));
      if (!body.success) {
        return err(
          new AppError('DEPENDENCY_UNAVAILABLE', 'Google sign-in returned an unexpected response'),
        );
      }
      cached = {
        token: new Secret(body.data.access_token),
        expiresAt: now + body.data.expires_in * 1000,
      };
      return ok(cached.token);
    },
  };
}
