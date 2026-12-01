import { loadConfig, type Environment } from '@agency-os/config';
import { systemClock, type Clock } from '@agency-os/kernel';
import { openIdProvider, type IdentityProvider } from './auth/identity-provider';
import { callbackUrl, consoleConfigSchema, type ConsoleConfig } from './config';
import { SessionStore } from './session/session-store';
import { createValkeyClient, valkeyKeyValue } from './session/valkey-key-value';

/** The console's long-lived services, built once per process from validated configuration. */
export interface ConsoleRuntime {
  readonly config: ConsoleConfig;
  readonly clock: Clock;
  readonly store: SessionStore;
  readonly identityProvider: IdentityProvider;
}

/**
 * Composition root. Fails fast on invalid configuration; the error names the variables that are
 * wrong but never their values.
 */
export function buildRuntime(environment: Environment): ConsoleRuntime {
  const loaded = loadConfig(consoleConfigSchema, environment);
  if (!loaded.ok) throw loaded.error;
  const config = loaded.value;
  const clock = systemClock;
  const store = new SessionStore(
    valkeyKeyValue(createValkeyClient(config.VALKEY_URL.reveal().href)),
    clock,
    { idleSeconds: config.SESSION_IDLE_SECONDS, absoluteSeconds: config.SESSION_ABSOLUTE_SECONDS },
  );
  const identityProvider = openIdProvider({
    issuer: config.OIDC_ISSUER,
    clientId: config.OIDC_CLIENT_ID,
    clientSecret: config.OIDC_CLIENT_SECRET.reveal(),
    redirectUri: callbackUrl(config),
    clock,
  });
  return { config, clock, store, identityProvider };
}
