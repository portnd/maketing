import { Valkey } from 'iovalkey';
import type { SessionKeyValue } from './session-store';

/**
 * A client for the request path: commands fail fast while Valkey is down instead of queueing,
 * so a page shows an error rather than hanging.
 */
export function createValkeyClient(url: string): Valkey {
  const client = new Valkey(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
  // Connection errors surface where it matters, as rejected commands (the page then shows its
  // error boundary); the client keeps reconnecting in the background.
  client.on('error', () => undefined);
  return client;
}

/** Session storage on Valkey. The console's ACL user may only touch `console:*` keys. */
export function valkeyKeyValue(client: Valkey): SessionKeyValue {
  return {
    async get(key) {
      return (await client.get(key)) ?? undefined;
    },
    async set(key, value, ttlSeconds) {
      await client.set(key, value, 'EX', ttlSeconds);
    },
    async setIfAbsent(key, value, ttlMilliseconds) {
      return (await client.set(key, value, 'PX', ttlMilliseconds, 'NX')) === 'OK';
    },
    async delete(key) {
      await client.del(key);
    },
  };
}
