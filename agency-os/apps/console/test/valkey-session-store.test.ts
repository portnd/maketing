/** The session store against a real Valkey (the same image as every environment). */
import { ManualClock } from '@agency-os/testing';
import type { Valkey } from 'iovalkey';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionStore } from '../src/server/session/session-store';
import { createValkeyClient, valkeyKeyValue } from '../src/server/session/valkey-key-value';
import { tokens } from './fakes';

describe('sessions on Valkey', () => {
  let container: StartedTestContainer;
  let client: Valkey;

  beforeAll(async () => {
    container = await new GenericContainer('valkey/valkey:8.1-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start();
    client = createValkeyClient(
      `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
    );
    await new Promise<void>((resolve) =>
      client.once('ready', () => {
        resolve();
      }),
    );
  });

  afterAll(async () => {
    await client.quit();
    await container.stop();
  });

  beforeEach(async () => {
    await client.flushall();
  });

  it('stores, reads and deletes values with a TTL', async () => {
    const kv = valkeyKeyValue(client);
    await kv.set('console:k', 'v', 60);
    expect(await kv.get('console:k')).toBe('v');
    expect(await client.ttl('console:k')).toBeGreaterThan(58);
    await kv.delete('console:k');
    expect(await kv.get('console:k')).toBeUndefined();
  });

  it('sets only when absent, with a millisecond TTL', async () => {
    const kv = valkeyKeyValue(client);
    expect(await kv.setIfAbsent('console:lock', '1', 5000)).toBe(true);
    expect(await kv.setIfAbsent('console:lock', '1', 5000)).toBe(false);
    expect(await client.pttl('console:lock')).toBeGreaterThan(4000);
  });

  it('runs a whole session lifecycle and lets Valkey expire idle sessions', async () => {
    const clock = new ManualClock(new Date());
    const store = new SessionStore(valkeyKeyValue(client), clock, {
      idleSeconds: 1,
      absoluteSeconds: 60,
    });
    const id = await store.create('user-1', tokens());
    expect((await store.read(id))?.subject).toBe('user-1');
    const keys = await client.keys('console:session:*');
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(id);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await client.keys('console:session:*')).toEqual([]);
  });

  it('rejects commands quickly while Valkey is unreachable', async () => {
    const offline = createValkeyClient('redis://127.0.0.1:1');
    const started = Date.now();
    await expect(valkeyKeyValue(offline).get('console:x')).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
    offline.disconnect();
  });
});
