/** Ideas to pick from against PostgreSQL 17 (ADR 0062). */
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createContentService, type ContentService } from '../src/application/content-service.js';
import { createIdeaService, type IdeaService } from '../src/application/idea-service.js';
import type { BrandRef, BrandSource } from '../src/application/ports.js';
import {
  createProductionService,
  type ProductionService,
} from '../src/application/production-service.js';
import type { CustomerGroups, IdeaBatch, IdeaGroupInput } from '../src/domain/ideas.js';
import type { ProductionJob } from '../src/domain/production.js';
import { createKyselyContentUnitOfWork } from '../src/infrastructure/kysely-content.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const TEAM = { type: 'user' as const, id: 'team' };
const WORKER = { type: 'user' as const, id: 'worker' };

function value<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw result.error;
  return result.value;
}
const problem = (result: Result<unknown, AppError>) =>
  result.ok ? 'ok' : [result.error.code, result.error.details?.['reason']];

const learned = { worked: ['คลิปก่อนและหลัง'], notWorked: ['ภาพโปรอย่างเดียว'], gaps: [] };
const group = (name: string, over: Partial<IdeaGroupInput> = {}): IdeaGroupInput => ({
  name,
  audience: 'b2c',
  ideas: [1, 2, 3].map((n) => ({
    title: `${name} ${String(n)}`,
    hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
    hookType: 'question',
    goal: 'line_add',
    reason: 'โพสต์เล็บเรียบได้คนทักมากกว่า',
    brief: 'คลิปสั้นจากงานจริงสามชุด',
    sources: ['https://example.com/post'],
  })),
  ...over,
});

describe('content ideas (PostgreSQL)', () => {
  let db: Database;
  let ideas: IdeaService;
  let production: ProductionService;
  let content: ContentService;
  let ref: BrandRef;
  let customers: CustomerGroups;
  const known = new Set<string>();
  const clock = new ManualClock('2026-12-18T03:00:00.000Z');
  const brands: BrandSource = {
    brandExists: ({ brandId }) => Promise.resolve(known.has(brandId)),
    approvedGuardrails: () => Promise.resolve(null),
    businessModel: ({ brandId }) =>
      Promise.resolve(known.has(brandId) ? { businessModel: null, claimPacks: [] } : null),
  };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'content-ideas-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    const uow = createKyselyContentUnitOfWork({ db, ids, clock });
    const source = { customers: () => Promise.resolve(customers) };
    ideas = createIdeaService({ uow, brands, customers: source, ids, clock });
    production = createProductionService({ uow, brands, ids, clock });
    content = createContentService({ uow, brands, ids, clock });
  });
  afterAll(() => db.destroy());

  async function brand(tenantId: TenantId = ids.next<'TenantId'>()): Promise<BrandRef> {
    const brandId = ids.next<'BrandId'>();
    await withClient(adminUrl, async (client) => {
      await client.query(
        'INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING',
        [tenantId, `id-${randomBytes(5).toString('hex')}`],
      );
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenantId, `Brand ${brandId}`],
      );
    });
    known.add(brandId);
    return { tenantId, brandId };
  }
  beforeEach(async () => {
    customers = { personas: [], audiences: [] };
    ref = await brand();
  });

  const ask = () => ideas.research({ ...ref, actor: TEAM });
  async function held(): Promise<ProductionJob> {
    const job = value(await production.take({ tenantId: ref.tenantId, actor: WORKER }));
    if (job === null) throw new Error('nothing to take');
    return job;
  }
  const save = (job: ProductionJob, groups: readonly IdeaGroupInput[], attempt = job.attempts) =>
    ideas.save({ ...ref, actor: WORKER, jobId: job.id, attempt, learned, groups });
  async function round(...names: string[]): Promise<IdeaBatch> {
    value(await ask());
    return value(
      await save(
        await held(),
        names.map((name) => group(name)),
      ),
    );
  }
  const order = (ideaIds: readonly string[], of: BrandRef = ref) =>
    ideas.order({ ...of, actor: TEAM, ideaIds });
  const audited = (targetId: string) =>
    withClient(adminUrl, async (client) => {
      const { rows } = await client.query<{ action: string }>(
        'SELECT action FROM core.audit_events WHERE target_id = $1 ORDER BY occurred_at, id',
        [targetId],
      );
      return rows.map(({ action }) => action.replace('content.', ''));
    });

  it('goes from the button to ideas for every customer group', async () => {
    expect(value(await ideas.board(ref))).toEqual({ batch: null, research: null });
    const asked = value(await ask());
    expect(asked).toMatchObject({
      kind: 'ideas',
      itemId: null,
      style: null,
      basis: null,
      status: 'queued',
    });
    expect(value(await ideas.board(ref)).research).toEqual(asked);

    const job = await held();
    expect(job).toMatchObject({ id: asked.id, status: 'working' });
    const report = { outcome: 'working', note: 'ดูผลโพสต์เก่า' } as const;
    value(await production.report({ ...ref, actor: WORKER, jobId: job.id, attempt: 1, report }));
    expect(value(await ideas.board(ref)).research?.steps).toMatchObject([{ note: report.note }]);
    expect(value(await production.queue(ref)).jobs).toMatchObject([{ id: job.id }]);

    const batch = value(await save(job, [group('เจ้าสาว'), group('คนทำงาน')]));
    const board = value(await ideas.board(ref));
    expect(board.batch).toEqual(batch);
    expect(board.batch?.ideas.map((idea) => idea.group)).toEqual([
      ...Array<string>(3).fill('เจ้าสาว'),
      ...Array<string>(3).fill('คนทำงาน'),
    ]);
    expect(board.research).toMatchObject({ status: 'done', steps: [{ note: report.note }] });
    expect(value(await production.queue(ref)).jobs).toEqual([]);
    expect(await audited(ref.brandId)).toEqual([
      'production_requested',
      'production_taken',
      'production_done',
    ]);
  });

  it('asks once however often the button is pressed, also at the same moment', async () => {
    const jobs = await Promise.all([ask(), ask(), ask()]);
    expect(new Set(jobs.map((job) => value(job).id)).size).toBe(1);
  });

  it('offers the newest round, and keeps the old one', async () => {
    await round('เจ้าสาว');
    clock.advance(1_000);
    const second = await round('คนทำงาน');
    expect(value(await ideas.board(ref)).batch).toEqual(second);
  });

  it('turns the picked ideas into pieces in the queue, in order, once', async () => {
    const batch = await round('เจ้าสาว', 'คนทำงาน');
    const [first, , , fourth] = batch.ideas.map((idea) => idea.id);
    const picked = [fourth ?? '', (first ?? '').toUpperCase()];
    const jobs = value(await order(picked));
    expect(jobs).toMatchObject([
      { kind: 'make', style: 'cutout-poster', basis: 'template', status: 'queued' },
      { kind: 'make', style: 'cutout-poster', basis: 'template', status: 'queued' },
    ]);
    const board = value(await ideas.board(ref)).batch?.ideas ?? [];
    expect(board.map((idea) => idea.itemId)).toEqual([
      jobs[0]?.itemId,
      null,
      null,
      jobs[1]?.itemId,
      null,
      null,
    ]);
    const itemId = jobs[0]?.itemId ?? null;
    if (itemId === null) throw new Error('no item');
    const { item } = value(await content.getItem({ ...ref, itemId, side: 'team' }));
    expect(item).toMatchObject({
      status: 'draft',
      format: 'media_set',
      title: 'เจ้าสาว 1',
      goal: 'line_add',
      mediaNotes: 'กลุ่มลูกค้า: เจ้าสาว\n\nคลิปสั้นจากงานจริงสามชุด',
    });
    expect(await audited(itemId)).toEqual(['item_created', 'production_requested']);

    expect(value(await order(picked))).toEqual([]);
    expect(value(await production.queue(ref)).jobs).toHaveLength(2);
    expect(await held()).toMatchObject({ itemId });
  });

  it('makes the picked ideas in the style asked for, and refuses one that is not ready', async () => {
    const batch = await round('เจ้าสาว');
    const [first, second] = batch.ideas.map((idea) => idea.id);
    const refused = await ideas.order({
      ...ref,
      actor: TEAM,
      ideaIds: [first ?? ''],
      style: 'doodle-room',
    });
    expect(problem(refused)).toEqual(['VALIDATION_FAILED', undefined]);
    expect(value(await production.queue(ref)).jobs).toEqual([]);
    const jobs = value(
      await ideas.order({
        ...ref,
        actor: TEAM,
        ideaIds: [first ?? '', second ?? ''],
        style: 'cutout-poster',
      }),
    );
    expect(jobs.map((job) => job.style)).toEqual(['cutout-poster', 'cutout-poster']);
    expect(await held()).toMatchObject({ id: jobs[0]?.id, style: 'cutout-poster' });
    // An order for ideas is for the whole brand and has no style.
    const research = value(await ideas.board(ref)).research;
    await expect(
      withClient(adminUrl, (client) =>
        client.query(`UPDATE content.production_jobs SET style = 'cutout-poster' WHERE id = $1`, [
          research?.id,
        ]),
      ),
    ).rejects.toThrow(/production_jobs_style_valid/);
  });

  it('makes the picked ideas from a template or new as asked, and refuses another basis', async () => {
    const batch = await round('เจ้าสาว');
    const [first, second] = batch.ideas.map((idea) => idea.id);
    const refused = await ideas.order({ ...ref, actor: TEAM, ideaIds: [first ?? ''], basis: '' });
    expect(problem(refused)).toEqual(['VALIDATION_FAILED', undefined]);
    expect(value(await production.queue(ref)).jobs).toEqual([]);
    const jobs = value(
      await ideas.order({
        ...ref,
        actor: TEAM,
        ideaIds: [first ?? '', second ?? ''],
        basis: 'new',
      }),
    );
    expect(jobs.map((job) => job.basis)).toEqual(['new', 'new']);
    expect(await held()).toMatchObject({ id: jobs[0]?.id, basis: 'new' });
    // An order for ideas is for the whole brand and starts from nothing.
    const research = value(await ideas.board(ref)).research;
    await expect(
      withClient(adminUrl, (client) =>
        client.query(`UPDATE content.production_jobs SET basis = 'template' WHERE id = $1`, [
          research?.id,
        ]),
      ),
    ).rejects.toThrow(/production_jobs_basis_valid/);
  });

  it('never makes an idea twice when two people press at once', async () => {
    const batch = await round('เจ้าสาว');
    const all = batch.ideas.map((idea) => idea.id);
    const jobs = await Promise.all([order(all), order([...all].reverse())]);
    expect(jobs.flatMap((job) => value(job))).toHaveLength(3);
  });

  it('keeps the round when a worker forgot a customer group', async () => {
    customers = { personas: [], audiences: ['เจ้าสาว', 'คนทำงาน'] };
    value(await ask());
    const job = await held();
    expect(problem(await save(job, [group('เจ้าสาว')]))).toEqual([
      'VALIDATION_FAILED',
      'group_missing',
    ]);
    expect(value(await save(job, [group('เจ้าสาว'), group('คนทำงาน')])).ideas).toHaveLength(6);
  });

  it('takes a single idea for a group, because a quota only breeds repeats', async () => {
    value(await ask());
    const job = await held();
    const one = group('เจ้าสาว');
    expect(value(await save(job, [{ ...one, ideas: one.ideas.slice(0, 1) }])).ideas).toHaveLength(
      1,
    );
  });

  it('names the confirmed persona on the piece', async () => {
    const id = ids.next<'PersonaId'>();
    const reviewer = ids.next<'UserId'>();
    await withClient(adminUrl, async (client) => {
      await client.query(
        `INSERT INTO core.users (id, idp_subject, email, display_name)
         VALUES ($1, $2, $3, 'Reviewer')`,
        [reviewer, `idp|${reviewer}`, `${reviewer}@example.com`],
      );
      await client.query(
        `INSERT INTO insight.personas (id, tenant_id, brand_id, name, audience, description, lead_goal, cta, status, last_confirmed_at, decided_by, decided_at, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'มด', 'b2c', 'd', 'line_add', 'Book', 'confirmed', now(), $4, now(), 'system', 'seed')`,
        [id, ref.tenantId, ref.brandId, reviewer],
      );
    });
    customers = { personas: [{ id, name: 'มด', audience: 'b2c' }], audiences: [] };
    value(await ask());
    const batch = value(await save(await held(), [group('เจ้าสาว', { personaId: id })]));
    const [job] = value(await order([batch.ideas[0]?.id ?? '']));
    const itemId = job?.itemId ?? null;
    if (itemId === null) throw new Error('no item');
    const { item } = value(await content.getItem({ ...ref, itemId, side: 'team' }));
    expect(item.personaId).toBe(id);
  });

  it('refuses a goal the brand does not use', async () => {
    value(await ask());
    const job = await held();
    const [idea] = group('x').ideas;
    if (idea === undefined) throw new Error('no idea');
    const odd = { ...idea, goal: 'purchase' };
    const saved = await save(job, [group('x', { ideas: [odd, idea, idea] })]);
    expect(problem(saved)).toEqual(['CONFLICT', 'goal_not_in_playbook']);
  });

  it('saves only for the worker that holds the order for ideas', async () => {
    value(await ask());
    const job = await held();
    expect(problem(await save(job, [group('x')], 2))).toEqual(['CONFLICT', 'not_yours']);
    value(await ideas.cancelResearch({ ...ref, actor: TEAM }));
    expect(problem(await save(job, [group('x')]))).toEqual(['CONFLICT', 'not_yours']);
    expect(problem(await ideas.cancelResearch({ ...ref, actor: TEAM }))).toEqual([
      'CONFLICT',
      'not_queued',
    ]);
    const batch = await round('เจ้าสาว');
    value(await order([batch.ideas[0]?.id ?? '']));
    // An order for a piece is not an order for ideas.
    expect(problem(await save(await held(), [group('x')]))).toEqual(['NOT_FOUND', undefined]);
  });

  it('keeps brands and workspaces apart', async () => {
    const batch = await round('เจ้าสาว');
    const one = [batch.ideas[0]?.id ?? ''];
    const unknown = ['NOT_FOUND', undefined];
    for (const other of [await brand(ref.tenantId), await brand()]) {
      expect(value(await ideas.board(other))).toEqual({ batch: null, research: null });
      expect(problem(await order(one, other))).toEqual(unknown);
    }
    const nowhere = { ...ref, brandId: ids.next<'BrandId'>() };
    expect(problem(await ideas.board(nowhere))).toEqual(unknown);
    expect(problem(await ideas.research({ ...nowhere, actor: TEAM }))).toEqual(unknown);
    expect(problem(await order(one, nowhere))).toEqual(unknown);
    const jobId = ids.next<'ProductionJobId'>();
    const found = { actor: WORKER, jobId, attempt: 1, learned, groups: [group('x')] };
    expect(problem(await ideas.save({ ...nowhere, ...found }))).toEqual(unknown);
    // One unknown idea, and none of them is ordered.
    expect(problem(await order([...one, ids.next<'IdeaId'>()]))).toEqual(unknown);
    expect(value(await production.queue(ref)).jobs).toEqual([]);
    expect(problem(await order([]))).toEqual(['VALIDATION_FAILED', undefined]);
  });
});
