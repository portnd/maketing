import { Valkey } from 'iovalkey';

export type ValkeyClient = Valkey;

export interface ValkeyClientOptions {
  /** `rediss://` (TLS) in every deployed environment; `redis://` only locally. */
  readonly url: string;
  readonly connectTimeoutMs?: number;
}

/**
 * A client tuned for request-path use: commands fail immediately while the
 * connection is down instead of queueing, so callers that fail open (rate
 * limiting) never stall a request waiting for Valkey.
 */
export function createValkeyClient(options: ValkeyClientOptions): ValkeyClient {
  return new Valkey(options.url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: options.connectTimeoutMs ?? 2_000,
    // Reconnect with capped backoff; never give up (Valkey outages are transient).
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
}

/** Resolves once the client can serve commands; rejects after `timeoutMs`. */
export function waitUntilReady(client: ValkeyClient, timeoutMs: number): Promise<void> {
  if (client.status === 'ready') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off('ready', onReady);
      reject(new Error(`Valkey not ready within ${String(timeoutMs)} ms`));
    }, timeoutMs);
    function onReady(): void {
      clearTimeout(timer);
      resolve();
    }
    client.once('ready', onReady);
  });
}
