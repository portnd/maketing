import type { Clock } from '@agency-os/kernel';
import * as oidc from 'openid-client';
import type { SessionTokens } from '../session/session-store';

/** What the callback must check against what was sent (ADR 0027 §2). */
export interface LoginChecks {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
}

export interface LoginStart extends LoginChecks {
  readonly authorizationUrl: URL;
}

export interface CompletedLogin {
  readonly subject: string;
  readonly tokens: SessionTokens;
}

/** The identity provider as the console uses it. Keycloak in every environment. */
export interface IdentityProvider {
  startLogin(): Promise<LoginStart>;
  /** Exchanges the code; throws when any check fails (state, nonce, PKCE, issuer, ID token). */
  completeLogin(redirectedTo: URL, checks: LoginChecks): Promise<CompletedLogin>;
  refresh(refreshToken: string): Promise<SessionTokens>;
  logoutUrl(idToken: string | undefined, afterLogout: URL): Promise<URL>;
}

export interface OpenIdProviderOptions {
  readonly issuer: URL;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: URL;
  readonly clock: Clock;
  /** Test seam: the HTTP client openid-client uses. */
  readonly fetch?: oidc.CustomFetch;
}

type TokenResponse = oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;

/** Access tokens without `expires_in` are treated as five-minute tokens, the realm's lifetime. */
const DEFAULT_ACCESS_TOKEN_SECONDS = 300;

function toSessionTokens(response: TokenResponse, now: number): SessionTokens {
  return {
    accessToken: response.access_token,
    // The raw `expires_in`, measured from the injected clock (the library's `expiresIn()` counts
    // down on the wall clock, which makes the result depend on when it is read).
    accessTokenExpiresAt: now + (response.expires_in ?? DEFAULT_ACCESS_TOKEN_SECONDS) * 1000,
    refreshToken: response.refresh_token,
    idToken: response.id_token,
  };
}

/**
 * Keycloak through `openid-client` (a certified relying-party library): discovery, authorization
 * code + PKCE S256 with state and nonce, ID-token validation and the refresh grant. The client
 * is confidential; its secret never leaves the server.
 */
export function openIdProvider(options: OpenIdProviderOptions): IdentityProvider {
  let configuration: Promise<oidc.Configuration> | undefined;

  function discover(): Promise<oidc.Configuration> {
    configuration ??= oidc
      .discovery(
        options.issuer,
        options.clientId,
        { client_secret: options.clientSecret },
        oidc.ClientSecretBasic(options.clientSecret),
        {
          ...(options.fetch === undefined ? {} : { [oidc.customFetch]: options.fetch }),
          // Plain http is accepted only for a local development issuer (config rejects it for
          // an https console).
          ...(options.issuer.protocol === 'http:'
            ? // eslint-disable-next-line @typescript-eslint/no-deprecated -- local dev issuer only; config refuses http for an https console
              { execute: [oidc.allowInsecureRequests] }
            : {}),
        },
      )
      .catch((error: unknown) => {
        // Try discovery again on the next request instead of caching the failure.
        configuration = undefined;
        throw error;
      });
    return configuration;
  }

  return {
    async startLogin() {
      const config = await discover();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const authorizationUrl = oidc.buildAuthorizationUrl(config, {
        redirect_uri: options.redirectUri.href,
        scope: 'openid',
        code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        state,
        nonce,
      });
      return { authorizationUrl, state, nonce, codeVerifier };
    },

    async completeLogin(redirectedTo, checks) {
      const config = await discover();
      const response = await oidc.authorizationCodeGrant(config, redirectedTo, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = response.claims();
      if (claims === undefined) throw new Error('the token response carried no ID token');
      return {
        subject: claims.sub,
        tokens: toSessionTokens(response, options.clock.now().getTime()),
      };
    },

    async refresh(refreshToken) {
      const config = await discover();
      const response = await oidc.refreshTokenGrant(config, refreshToken);
      return toSessionTokens(response, options.clock.now().getTime());
    },

    async logoutUrl(idToken, afterLogout) {
      const config = await discover();
      return oidc.buildEndSessionUrl(config, {
        post_logout_redirect_uri: afterLogout.href,
        client_id: options.clientId,
        ...(idToken === undefined ? {} : { id_token_hint: idToken }),
      });
    },
  };
}
