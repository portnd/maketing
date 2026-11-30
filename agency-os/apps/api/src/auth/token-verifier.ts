import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface VerifiedToken {
  /** IdP subject (`sub`): opaque, stable user identifier. */
  readonly subject: string;
  readonly expiresAt: Date;
}

/** Port: validates a bearer access token and returns who it was issued to. */
export interface AccessTokenVerifier {
  verify(token: string): Promise<Result<VerifiedToken, AppError>>;
}

export interface JwtVerifierOptions {
  readonly issuer: string;
  readonly audience: string;
  /** Remote JWKS in production (`createRemoteJWKSet`), local key set in tests. */
  readonly keys: JWTVerifyGetKey;
  readonly clock: Clock;
  readonly clockToleranceSeconds?: number;
}

/** Asymmetric algorithms only: HS* (shared secret) and `none` are never accepted. */
export const ALLOWED_ALGORITHMS = ['RS256', 'PS256', 'ES256', 'EdDSA'] as const;
export const MAX_TOKEN_LENGTH = 8_192;

const rejected = (cause?: unknown) =>
  new AppError('UNAUTHENTICATED', 'Access token rejected', cause === undefined ? {} : { cause });

export function createJwtVerifier(options: JwtVerifierOptions): AccessTokenVerifier {
  return {
    async verify(token) {
      if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
        return err(rejected());
      }
      try {
        const { payload } = await jwtVerify(token, options.keys, {
          issuer: options.issuer,
          audience: options.audience,
          algorithms: [...ALLOWED_ALGORITHMS],
          clockTolerance: options.clockToleranceSeconds ?? 30,
          currentDate: options.clock.now(),
          requiredClaims: ['sub', 'exp', 'iat'],
        });
        const subject = payload.sub;
        if (
          subject === undefined ||
          subject.length === 0 ||
          subject.length > 255 ||
          payload.exp === undefined
        ) {
          return err(rejected());
        }
        return ok({ subject, expiresAt: new Date(payload.exp * 1000) });
      } catch (cause) {
        // The IdP's key endpoint being slow or down is our problem, not the caller's credentials.
        if (cause instanceof errors.JWKSTimeout || !(cause instanceof errors.JOSEError)) {
          return err(
            new AppError('DEPENDENCY_UNAVAILABLE', 'Identity provider keys unavailable', {
              cause,
              details: { dependency: 'oidc-jwks' },
            }),
          );
        }
        return err(rejected(cause));
      }
    },
  };
}
