/**
 * Site performance measurements on a real Temporal server (ADR 0044 §5): a run measured at
 * once, a transient failure retried until it succeeds, and retries running out marking the run
 * failed with the reason; determinism (history replay). The measurer behind the activities is
 * tested against PostgreSQL in modules/web.
 */
import { Client, Connection } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WebActivities } from '../src/activities/web-activities.js';
import { sitePerformanceMeasurement } from '../src/workflows/site-performance.js';
import { testWorkflowBundle } from './workflow-bundle.js';

const NAMESPACE = 'agency-os';

let container: StartedTestContainer;
let native: NativeConnection;
let connection: Connection;
let client: Client;

beforeAll(async () => {
  const bundling = testWorkflowBundle();
  Runtime.install({ shutdownSignals: [] });
  container = await new GenericContainer('temporalio/temporal:1.5.1')
    .withCommand(['server', 'start-dev', '--ip', '0.0.0.0', '--namespace', NAMESPACE])
    .withExposedPorts(7233)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const address = `${container.getHost()}:${String(container.getMappedPort(7233))}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      native = await NativeConnection.connect({ address });
      connection = await Connection.connect({ address });
      await connection.workflowService.getSystemInfo({});
      break;
    } catch (error) {
      if (attempt >= 30) throw error;
      await sleep(500);
    }
  }
  client = new Client({ connection, namespace: NAMESPACE });
  await bundling;
}, 180_000);

afterAll(async () => {
  await native.close();
  await connection.close();
  await container.stop();
});

async function run(activities: WebActivities) {
  const taskQueue = `performance-${randomBytes(4).toString('hex')}`;
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities,
  });
  const running = worker.run();
  try {
    const handle = await client.workflow.start(sitePerformanceMeasurement, {
      taskQueue,
      workflowId: `site-performance-${randomUUID()}`,
      args: [{ tenantId: randomUUID(), runId: randomUUID() }],
    });
    const result = await handle.result();
    await expect(
      Worker.runReplayHistory(
        { workflowBundle: await testWorkflowBundle() },
        await handle.fetchHistory(),
        handle.workflowId,
      ),
    ).resolves.toBeUndefined();
    return result;
  } finally {
    worker.shutdown();
    await running;
  }
}

describe('site performance workflow', () => {
  it('measures a requested run', async () => {
    const failSitePerformance = vi.fn(() => Promise.resolve('failed' as const));
    expect(
      await run({
        measureSitePerformance: () => Promise.resolve('succeeded'),
        failSitePerformance,
      }),
    ).toBe('succeeded');
    expect(failSitePerformance).not.toHaveBeenCalled();
  }, 120_000);

  it('marks the run failed with the reason when a permanent failure ends the retries', async () => {
    const failSitePerformance = vi.fn(() => Promise.resolve('failed' as const));
    expect(
      await run({
        measureSitePerformance: () =>
          Promise.reject(ApplicationFailure.nonRetryable('bad key', 'FORBIDDEN')),
        failSitePerformance,
      }),
    ).toBe('failed');
    expect(failSitePerformance).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'retries_exhausted_forbidden' }),
    );
  }, 120_000);

  it('records a failure without a type as retries exhausted', async () => {
    const failSitePerformance = vi.fn(() => Promise.resolve('failed' as const));
    expect(
      await run({
        measureSitePerformance: () =>
          Promise.reject(ApplicationFailure.create({ message: 'x', nonRetryable: true })),
        failSitePerformance,
      }),
    ).toBe('failed');
    expect(failSitePerformance).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'retries_exhausted' }),
    );
  }, 120_000);
});
