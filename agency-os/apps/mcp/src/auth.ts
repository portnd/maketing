import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface VerifiedCaller {
  /** The raw bearer token, passed on unchanged to the API. */
  readonly token: string;
  readonly subject: string;
}

export type VerifyResult =
  | { readonly ok: true; readonly caller: VerifiedCaller }
  | {
      readonly ok: false;
      readonly error: 'invalid_request' | 'invalid_token';
      readonly description: string;
    };

/** Short-lived tokens only: reject anything that claims to live longer than this. */
const MAX_TOKEN_LIFETIME_S = 24 * 60 * 60;
const BEARER = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;

/**
 * Checks the bearer token before any work (ADR 0029 §1): signature against the realm's keys,
 * issuer, audience, expiry. The API checks it again on every call; this rejects junk early and
 * lets the server answer with the OAuth challenge MCP clients expect.
 */
export function createTokenVerifier(deps: {
  readonly issuer: string;
  readonly audience: string;
  readonly keys: JWTVerifyGetKey;
}): (authorization: string | undefined) => Promise<VerifyResult> {
  return async (authorization) => {
    if (authorization === undefined || authorization === '') {
      return { ok: false, error: 'invalid_request', description: 'A bearer token is required' };
    }
    const match = BEARER.exec(authorization);
    const token = match?.[1];
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- checks the regex group is absent, compares no secret
    if (token === undefined) {
      return { ok: false, error: 'invalid_request', description: 'Malformed Authorization header' };
    }
    try {
      const { payload } = await jwtVerify(token, deps.keys, {
        issuer: deps.issuer,
        audience: deps.audience,
        algorithms: ['RS256', 'PS256', 'ES256'],
        requiredClaims: ['sub', 'exp', 'iat'],
        maxTokenAge: MAX_TOKEN_LIFETIME_S,
        clockTolerance: 30,
      });
      return { ok: true, caller: { token, subject: payload.sub ?? '' } };
    } catch (error) {
      const description =
        error instanceof errors.JWTExpired ? 'The token has expired' : 'The token is not valid';
      return { ok: false, error: 'invalid_token', description };
    }
  };
}

/** The RFC 6750 / MCP challenge, pointing clients at this server's resource metadata. */
export function bearerChallenge(
  resourceMetadataUrl: string,
  failure: { readonly error: string; readonly description: string },
): string {
  const quote = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `Bearer resource_metadata="${quote(resourceMetadataUrl)}", error="${failure.error}", error_description="${quote(failure.description)}"`;
}
