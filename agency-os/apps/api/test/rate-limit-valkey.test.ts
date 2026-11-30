/** Distributed rate limiting against a real Valkey (the same image as production). */
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createValkeyClient, waitUntilReady, type ValkeyClient } from '../src/adapters/valkey.js';
import { createTestApi, type TestApi } from './fakes.js';

describe('rate limiting with a shared Valkey store', () => {
  let container: StartedTestContainer;
  let valkey: ValkeyClient;

  beforeAll(async () => {
    container = await new GenericContainer('valkey/valkey:8.1-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start();
    valkey = createValkeyClient({
      url: `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
    });
    await waitUntilReady(valkey, 10_000);
  });

  afterAll(async () => {
    await valkey.quit();
    await container.stop();
  });

  beforeEach(async () => {
    await valkey.flushall();
  });

  it('talks to the real Valkey', async () => {
    expect(await valkey.ping()).toBe('PONG');
  });

  it('enforces one budget across several API instances', async () => {
    const options = { rateLimit: { max: 3, timeWindowMs: 60_000, store: valkey } };
    const [first, second] = await Promise.all([createTestApi(options), createTestApi(options)]);
    const instances: TestApi[] = [first, second];
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const instance = i % 2 === 0 ? first : second;
        statuses.push(
          (await instance.app.inject({ method: 'GET', url: '/openapi.json' })).statusCode,
        );
      }
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
      expect(await valkey.keys('agency-os:rate-limit:*')).toHaveLength(1);
    } finally {
      await Promise.all(instances.map((instance) => instance.app.close()));
    }
  });

  it('fails open when Valkey is unreachable, so an outage never takes the API down', async () => {
    const unreachable = createValkeyClient({ url: 'redis://127.0.0.1:1', connectTimeoutMs: 200 });
    unreachable.on('error', () => undefined);
    const api = await createTestApi({
      rateLimit: { max: 1, timeWindowMs: 60_000, store: unreachable },
    });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        statuses.push((await api.app.inject({ method: 'GET', url: '/openapi.json' })).statusCode);
      }
      expect(statuses).toEqual([200, 200, 200]);
    } finally {
      await api.app.close();
      unreachable.disconnect();
    }
  });

  it('reports readiness immediately for a connected client', async () => {
    await expect(waitUntilReady(valkey, 1)).resolves.toBeUndefined();
  });

  it('gives up waiting for an unreachable Valkey', async () => {
    const unreachable = createValkeyClient({ url: 'redis://127.0.0.1:1', connectTimeoutMs: 50 });
    unreachable.on('error', () => undefined);
    try {
      await expect(waitUntilReady(unreachable, 100)).rejects.toThrow('not ready within 100 ms');
    } finally {
      unreachable.disconnect();
    }
  });
});
