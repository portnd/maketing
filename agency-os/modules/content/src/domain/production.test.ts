import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONTENT_STATUSES, createContentItem, type ContentItem } from './content-item.js';
import type { ProductionPlan } from './production-plan.js';
import {
  checkPlanned,
  GAVE_UP_NOTE,
  MAX_PRODUCTION_ATTEMPTS,
  MAX_PRODUCTION_NOTE_CHARS,
  MAX_PRODUCTION_STEPS,
  orderIdeas,
  orderProduction,
  planJob,
  PRODUCTION_LEASE_MS,
  reportJob,
  settleJob,
  takeJob,
  type ProductionJob,
  type ProductionJobId,
} from './production.js';

const NOW = new Date('2026-12-18T03:00:00.000Z');
const LATER = new Date(NOW.getTime() + 60_000);
const PERSON = { type: 'user' as const, id: 'person' };
const WORKER = { type: 'user' as const, id: 'worker' };

function item(status: ContentItem['status']): ContentItem {
  const created = createContentItem(
    {
      format: 'media_set',
      channel: 'multi',
      audience: 'b2c',
      language: 'th',
      title: 'เซ็ตใหม่',
    },
    {
      id: 'item' as ContentItem['id'],
      tenantId: 'tenant' as TenantId,
      brandId: 'brand' as ContentItem['brandId'],
      createdBy: PERSON,
      now: NOW,
      status: 'idea',
    },
  );
  if (!created.ok) throw created.error;
  return { ...created.value, status };
}
const order = (status: ContentItem['status'], basis: 'template' | 'new' = 'template') =>
  orderProduction(
    item(status),
    { id: 'job' as ProductionJobId, by: PERSON, now: NOW },
    { style: 'cutout-poster', basis },
  );
function queued(): ProductionJob {
  const ordered = order('idea');
  if (!ordered.ok) throw ordered.error;
  return ordered.value;
}

describe('orderProduction', () => {
  it('queues a piece with nobody on it yet', () => {
    expect(queued()).toEqual({
      id: 'job',
      tenantId: 'tenant',
      brandId: 'brand',
      itemId: 'item',
      kind: 'make',
      style: 'cutout-poster',
      basis: 'template',
      status: 'queued',
      attempts: 0,
      note: null,
      steps: [],
      plan: null,
      requestedBy: PERSON,
      requestedAt: NOW,
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      finishedAt: null,
    });
  });

  it.each([
    ['idea', 'make'],
    ['draft', 'make'],
    ['changes_requested', 'fix'],
  ] as const)('%s is an order to %s', (status, kind) => {
    expect(order(status)).toMatchObject({ ok: true, value: { kind } });
  });

  it('keeps what the piece starts from, a template or nothing', () => {
    expect(order('idea', 'new')).toMatchObject({ ok: true, value: { basis: 'new' } });
    expect(order('changes_requested', 'new')).toMatchObject({
      ok: true,
      value: { kind: 'fix', basis: 'new' },
    });
  });

  it.each(
    CONTENT_STATUSES.filter((status) => !['idea', 'draft', 'changes_requested'].includes(status)),
  )('refuses an item in %s', (status) => {
    expect(order(status)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });
});

describe('orderIdeas', () => {
  it('is for the whole brand, not for one piece', () => {
    const brand = { tenantId: 'tenant' as TenantId, brandId: 'brand' as ContentItem['brandId'] };
    expect(orderIdeas(brand, { id: 'job' as ProductionJobId, by: PERSON, now: NOW })).toMatchObject(
      {
        ...brand,
        kind: 'ideas',
        itemId: null,
        style: null,
        basis: null,
        status: 'queued',
        attempts: 0,
      },
    );
  });
});

describe('takeJob', () => {
  it('gives the job to one worker for two hours', () => {
    expect(takeJob(queued(), WORKER, LATER)).toMatchObject({
      status: 'working',
      attempts: 1,
      claimedBy: WORKER,
      claimedAt: LATER,
      leaseExpiresAt: new Date(LATER.getTime() + PRODUCTION_LEASE_MS),
      finishedAt: null,
    });
  });

  it('forgets what the worker before it said', () => {
    const left = {
      ...takeJob(queued(), WORKER, NOW),
      note: 'rendering',
      steps: [{ at: NOW, note: 'rendering' }],
    };
    expect(takeJob(left, WORKER, LATER)).toMatchObject({ attempts: 2, note: null, steps: [] });
  });

  it('asks a person after three dropped tries', () => {
    let job = queued();
    for (let i = 0; i < MAX_PRODUCTION_ATTEMPTS; i += 1) job = takeJob(job, WORKER, NOW);
    expect(takeJob(job, WORKER, LATER)).toMatchObject({
      status: 'blocked',
      attempts: MAX_PRODUCTION_ATTEMPTS,
      note: GAVE_UP_NOTE,
      leaseExpiresAt: null,
      finishedAt: LATER,
    });
  });
});

describe('reportJob', () => {
  const held = takeJob(queued(), WORKER, NOW);

  it('keeps the job for another while', () => {
    expect(reportJob(held, 1, { outcome: 'working', note: ' ตัดคลิป ' }, LATER)).toMatchObject({
      ok: true,
      value: {
        status: 'working',
        note: 'ตัดคลิป',
        leaseExpiresAt: new Date(LATER.getTime() + PRODUCTION_LEASE_MS),
        finishedAt: null,
      },
    });
  });

  it('lists what the worker did, the newest steps only', () => {
    let job = held;
    for (let i = 0; i <= MAX_PRODUCTION_STEPS; i += 1) {
      const reported = reportJob(job, 1, { outcome: 'working', note: `n${String(i)}` }, LATER);
      if (!reported.ok) throw reported.error;
      job = reported.value;
    }
    expect(job.steps).toHaveLength(MAX_PRODUCTION_STEPS);
    expect(job.steps[0]).toEqual({ at: LATER, note: 'n1' });
    // What it did stays readable after it stopped.
    const stopped = reportJob(job, 1, { outcome: 'blocked', note: 'x' }, LATER);
    expect(stopped.ok && stopped.value.steps).toEqual(job.steps);
  });

  it('gives the job back to a person with the reason', () => {
    expect(reportJob(held, 1, { outcome: 'blocked', note: 'ไม่มีรูปจริง' }, LATER)).toMatchObject({
      ok: true,
      value: {
        status: 'blocked',
        note: 'ไม่มีรูปจริง',
        leaseExpiresAt: null,
        finishedAt: LATER,
      },
    });
  });

  it('tells a worker that lost the job to stop', () => {
    const report = { outcome: 'working', note: 'x' } as const;
    const lost = { ok: false, error: { code: 'CONFLICT', details: { reason: 'not_yours' } } };
    // Another worker took it after the lease ran out.
    expect(reportJob(takeJob(held, WORKER, LATER), 1, report, LATER)).toMatchObject(lost);
    expect(reportJob(settleJob(held, 'cancelled', LATER), 1, report, LATER)).toMatchObject(lost);
    expect(reportJob(queued(), 0, report, LATER)).toMatchObject(lost);
  });

  it('takes a note of 1 to 500 characters, counted as people count them', () => {
    const say = (note: string) => reportJob(held, 1, { outcome: 'blocked', note }, LATER).ok;
    expect(say('   ')).toBe(false);
    expect(say('💅'.repeat(MAX_PRODUCTION_NOTE_CHARS))).toBe(true);
    expect(say('💅'.repeat(MAX_PRODUCTION_NOTE_CHARS + 1))).toBe(false);
    expect(reportJob(held, 1, { outcome: 'working', note: '' }, LATER)).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: { field: 'note' } },
    });
  });
});

describe('planJob', () => {
  const plan: ProductionPlan = {
    format: 'thing from life',
    message: 'สีเจล 750',
    idea: 'ใบเสร็จที่หยุดที่ 750',
    rejected: ['ปฏิทิน: ซ้ำ', 'กล่อง: ใช้แล้ว'],
    look: { ground: '#fbe571', typeface: 'Mono', motion: 'prints', opening: 'a receipt' },
    material: ['pictures/hand.jpg'],
    facts: [],
  };
  const held = () => takeJob(queued(), WORKER, NOW);

  it('writes the plan down, keeps the job for another while, and a later try finds it', () => {
    const planned = planJob(held(), 1, plan, LATER);
    if (!planned.ok) throw planned.error;
    expect(planned.value).toMatchObject({
      plan,
      status: 'working',
      leaseExpiresAt: new Date(LATER.getTime() + PRODUCTION_LEASE_MS),
    });
    expect(takeJob(planned.value, WORKER, LATER).plan).toEqual(plan);
  });

  it('refuses a lost job and an order for ideas', () => {
    const reason = (result: ReturnType<typeof planJob>) =>
      result.ok ? 'ok' : result.error.details?.['reason'];
    expect(reason(planJob(held(), 2, plan, LATER))).toBe('not_yours');
    const ideas = { ...held(), kind: 'ideas' as const, itemId: null };
    expect(reason(planJob(ideas, 1, plan, LATER))).toBe('not_a_piece');
  });

  it('is needed from the worker of a new piece, and from nobody else', () => {
    const reason = (job: ProductionJob | undefined, by = WORKER) => {
      const checked = checkPlanned(job, by);
      return checked.ok ? 'ok' : checked.error.details?.['reason'];
    };
    expect(reason(held())).toBe('plan_missing');
    expect(reason({ ...held(), plan })).toBe('ok');
    expect(reason({ ...held(), kind: 'fix' })).toBe('ok');
    expect(reason(held(), PERSON)).toBe('ok');
    expect(reason(queued())).toBe('ok');
    expect(reason(undefined)).toBe('ok');
  });
});

describe('a job, whatever happens to it', () => {
  const step = fc.constantFrom('take', 'working', 'blocked', 'done', 'cancelled');

  it('has a lease only while worked on and an end only when closed', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        let job = queued();
        for (const action of steps) {
          if (job.finishedAt !== null) break;
          if (action === 'take') job = takeJob(job, WORKER, LATER);
          else if (action === 'done' || action === 'cancelled') job = settleJob(job, action, LATER);
          else {
            const reported = reportJob(job, job.attempts, { outcome: action, note: 'n' }, LATER);
            if (reported.ok) job = reported.value;
          }
          expect(job.leaseExpiresAt !== null).toBe(job.status === 'working');
          expect(job.finishedAt !== null).toBe(
            ['blocked', 'done', 'cancelled'].includes(job.status),
          );
          expect(job.attempts).toBeLessThanOrEqual(MAX_PRODUCTION_ATTEMPTS);
          expect(job.attempts === 0).toBe(job.claimedAt === null);
        }
      }),
    );
  });
});
