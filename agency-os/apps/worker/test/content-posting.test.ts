/**
 * The posting schedule on a real Temporal server (ADR 0053 §4): every due post is taken on, one
 * that fails or crashes never stops the others, a crash is not retried within the run, and the
 * workflow replays deterministically. The runner itself is tested in modules/content.
 */
import type { PostingOutcome, PostingRunner } from '@agency-os/content';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createContentPostingActivities } from '../src/activities/content-posting-activities.js';
import {
  CONTENT_POSTING_SCHEDULE_ID,
  ensureContentPostingSchedule,
} from '../src/scheduling/content-posting-schedule.js';
import { contentPostingDue } from '../src/workflows/content-posting.js';
import { testWorkflowBundle } from './workflow-bundle.js';

const NAMESPACE = 'agency-os';
const TASK_QUEUE = 'content-posting-tests';
// No worker listens here: the schedule is a real one, and tests run in random order, so a run that
// comes due in the middle of the workflow test must not reach its worker.
const SCHEDULE_QUEUE = 'content-posting-schedule-tests';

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

describe('contentPostingDue workflow', () => {
  it('takes on every due post, whatever happens to the others', async () => {
    const [first, second] = [
      uuidV7Generator.next<'TenantId'>(),
      uuidV7Generator.next<'TenantId'>(),
    ];
    const post = (tenantId: TenantId) => ({
      tenantId,
      brandId: uuidV7Generator.next<'BrandId'>(),
      itemId: uuidV7Generator.next<'ContentItemId'>(),
    });
    const posts = [post(first), post(first), post(first), post(second)];
    const outcomes: (PostingOutcome | 'crash')[] = ['published', 'crash', 'failed', 'published'];
    const advance = vi.fn<PostingRunner['advance']>((ref) => {
      const outcome = outcomes[posts.findIndex((one) => one.itemId === ref.itemId)];
      return outcome === undefined || outcome === 'crash'
        ? Promise.reject(new Error('database went away'))
        : Promise.resolve(outcome);
    });
    const worker = await Worker.create({
      connection: native,
      namespace: NAMESPACE,
      taskQueue: TASK_QUEUE,
      workflowBundle: await testWorkflowBundle(),
      shutdownGraceTime: '1s',
      shutdownForceTime: '5s',
      activities: createContentPostingActivities({
        runner: {
          due: (tenantId) => Promise.resolve(posts.filter((one) => one.tenantId === tenantId)),
          advance,
        },
        tenants: { withAutoPosting: () => Promise.resolve([first, second]) },
      }),
    });
    await worker.runUntil(async () => {
      const handle = await client.workflow.start(contentPostingDue, {
        taskQueue: TASK_QUEUE,
        workflowId: 'content-posting-test',
      });
      expect(await handle.result()).toEqual({
        tenants: 2,
        failed: 0,
        posts: { published: 2, crashed: 1, failed: 1 },
      });
      expect(advance).toHaveBeenCalledTimes(4);
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          await handle.fetchHistory(),
          handle.workflowId,
        ),
      ).resolves.toBeUndefined();
    });
  }, 120_000);
});

describe('ensureContentPostingSchedule', () => {
  it('creates the schedule once and leaves it alone afterwards', async () => {
    expect(await ensureContentPostingSchedule(client.schedule, SCHEDULE_QUEUE)).toBe('created');
    expect(await ensureContentPostingSchedule(client.schedule, SCHEDULE_QUEUE)).toBe('exists');
    const description = await client.schedule.getHandle(CONTENT_POSTING_SCHEDULE_ID).describe();
    expect(description.action).toMatchObject({
      type: 'startWorkflow',
      workflowType: 'contentPostingDue',
      taskQueue: SCHEDULE_QUEUE,
    });
    expect(description.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(
      ensureContentPostingSchedule({ create: () => Promise.reject(boom) }, 'q'),
    ).rejects.toBe(boom);
  });
});
