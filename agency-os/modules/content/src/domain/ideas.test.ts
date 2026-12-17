import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  charLength,
  MAX_MEDIA_NOTES_CHARS,
  MAX_TITLE_CHARS,
  type BrandId,
} from './content-item.js';
import type { ContentItemId } from './content-item.js';
import {
  createIdeaBatch,
  itemFromIdea,
  MAX_BRIEF_CHARS,
  MAX_GROUP_IDEAS,
  MAX_IDEA_GROUPS,
  MAX_LEARNED,
  MIN_GROUP_IDEAS,
  type BatchContext,
  type ContentIdea,
  type CustomerGroups,
  type IdeaBatchId,
  type IdeaGroupInput,
  type IdeaId,
  type IdeaInput,
  type Learned,
} from './ideas.js';
import type { ProductionJobId } from './production.js';

const NOW = new Date('2026-12-18T03:00:00.000Z');
const WORKER = { type: 'user' as const, id: 'worker' };
const PERSONA = '01938f3e-0000-7000-8000-0000000000a1';
const NOBODY: CustomerGroups = { personas: [], audiences: [] };
const LEARNED: Learned = { worked: ['คลิปก่อนและหลัง'], notWorked: [], gaps: [] };

const idea = (over: Partial<IdeaInput> = {}): IdeaInput => ({
  title: 'เล็บสุภาพไปประชุมได้',
  hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
  reason: 'โพสต์เล็บเรียบได้คนทักมากกว่า',
  brief: 'คลิปสั้นจากงานจริงสามชุด',
  ...over,
});
const group = (over: Partial<IdeaGroupInput> = {}): IdeaGroupInput => ({
  name: 'คนทำงานออฟฟิศ',
  audience: 'b2c',
  ideas: [idea(), idea(), idea()],
  ...over,
});
function create(groups: readonly IdeaGroupInput[], customers = NOBODY, learned: Learned = LEARNED) {
  let next = 0;
  const context: BatchContext = {
    id: 'batch' as IdeaBatchId,
    tenantId: 'tenant' as TenantId,
    brandId: 'brand' as BrandId,
    jobId: 'job' as ProductionJobId,
    createdBy: WORKER,
    now: NOW,
    nextIdeaId: () => `idea-${String((next += 1))}` as IdeaId,
    customers,
  };
  return createIdeaBatch({ learned, groups }, context);
}
const problem = (result: ReturnType<typeof create>) =>
  result.ok ? 'ok' : [result.error.details?.['field'], result.error.details?.['reason']];
const only = (over: Partial<IdeaInput>) => create([group({ ideas: [idea(over), idea(), idea()] })]);

describe('createIdeaBatch', () => {
  it('numbers the ideas over the groups and tidies what came in', () => {
    const found = create([
      group({ name: ' คนทำงาน \n ออฟฟิศ ' }),
      group({
        name: 'เจ้าสาว',
        ideas: [
          idea({
            hookType: 'question',
            goal: 'line_add',
            sources: ['https://example.com/a', 'https://example.com/a'],
          }),
          idea(),
          idea(),
        ],
      }),
    ]);
    if (!found.ok) throw found.error;
    expect(found.value).toMatchObject({ jobId: 'job', learned: LEARNED, createdAt: NOW });
    expect(found.value.ideas.map((one) => one.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(found.value.ideas[0]).toEqual({
      ...idea(),
      id: 'idea-1',
      tenantId: 'tenant',
      brandId: 'brand',
      batchId: 'batch',
      position: 1,
      group: 'คนทำงาน ออฟฟิศ',
      audience: 'b2c',
      personaId: null,
      hookType: null,
      goal: null,
      sources: [],
      itemId: null,
    });
    expect(found.value.ideas[3]).toMatchObject({
      group: 'เจ้าสาว',
      hookType: 'question',
      goal: 'line_add',
      sources: ['https://example.com/a'],
    });
  });

  it('covers every confirmed persona', () => {
    const customers: CustomerGroups = {
      personas: [{ id: PERSONA, name: 'มด', audience: 'b2c' }],
      // Personas are the better answer, so the profile's list is not asked for as well.
      audiences: ['คนอื่น'],
    };
    expect(problem(create([group()], customers))).toEqual(['groups', 'group_missing']);
    const covered = create(
      [group({ personaId: PERSONA.toUpperCase() }), group({ name: 'ใหม่' })],
      customers,
    );
    expect(covered.ok && covered.value.ideas[0]?.personaId).toBe(PERSONA);
    expect(problem(create([group({ personaId: PERSONA, audience: 'b2b' })], customers))).toEqual([
      'personaId',
      'persona_unusable',
    ]);
    const stranger = PERSONA.replace('a1', 'a2');
    expect(
      problem(
        create(
          [group({ personaId: PERSONA }), group({ name: 'x', personaId: stranger })],
          customers,
        ),
      ),
    ).toEqual(['personaId', 'persona_unusable']);
  });

  it('covers every audience of the profile when there are no personas', () => {
    const customers = { personas: [], audiences: ['เจ้าสาว', 'คนทำงานออฟฟิศ'] };
    expect(problem(create([group()], customers))).toEqual(['groups', 'group_missing']);
    expect(problem(create([group(), group({ name: ' เจ้าสาว ' })], customers))).toBe('ok');
  });

  it('refuses the same group twice, none, or too many', () => {
    expect(problem(create([group(), group()]))).toEqual(['groups', undefined]);
    expect(problem(create([]))).toEqual(['groups', undefined]);
    const many = Array.from({ length: MAX_IDEA_GROUPS + 1 }, (_, i) => group({ name: String(i) }));
    expect(problem(create(many))).toEqual(['groups', undefined]);
    expect(problem(create(many.slice(1)))).toBe('ok');
    expect(problem(create([group({ name: ' ' })]))).toEqual(['name', undefined]);
  });

  it('wants a real choice in every group', () => {
    const some = (length: number) =>
      create([group({ ideas: Array.from({ length }, () => idea()) })]);
    expect(problem(some(MIN_GROUP_IDEAS - 1))).toEqual(['ideas', undefined]);
    expect(problem(some(MAX_GROUP_IDEAS))).toBe('ok');
    expect(problem(some(MAX_GROUP_IDEAS + 1))).toEqual(['ideas', undefined]);
  });

  it.each([
    ['title', { title: '' }],
    ['hook', { hook: ' ' }],
    ['hook', { hook: 'x'.repeat(301) }],
    ['hookType', { hookType: 'magic' }],
    ['goal', { goal: 'fame' }],
    ['reason', { reason: '' }],
    ['brief', { brief: 'x'.repeat(MAX_BRIEF_CHARS + 1) }],
    ['sources', { sources: ['http://example.com'] }],
    [
      'sources',
      { sources: Array.from({ length: 11 }, (_, i) => `https://example.com/${String(i)}`) },
    ],
  ] as const)('refuses a bad %s', (field, over) => {
    expect(problem(only(over))).toEqual([field, undefined]);
  });

  it('refuses an audience nobody knows', () => {
    expect(problem(create([group({ audience: 'everyone' })]))).toEqual(['audience', undefined]);
  });

  it('must say what the results show, or what is missing', () => {
    const learn = (learned: Partial<Learned>) =>
      problem(create([group()], NOBODY, { worked: [], notWorked: [], gaps: [], ...learned }));
    expect(learn({})).toEqual(['worked', undefined]);
    expect(learn({ gaps: ['ยังไม่เชื่อม Meta'] })).toBe('ok');
    expect(learn({ worked: Array.from({ length: MAX_LEARNED + 1 }, () => 'x') })).toEqual([
      'worked',
      undefined,
    ]);
    expect(learn({ notWorked: [''] })).toEqual(['notWorked', undefined]);
    expect(learn({ gaps: ['x'.repeat(301)] })).toEqual(['gaps', undefined]);
  });
});

describe('itemFromIdea', () => {
  const made = (over: Partial<ContentIdea>, personas: CustomerGroups['personas'] = []) => {
    const batch = create([group()]);
    if (!batch.ok) throw batch.error;
    const first = batch.value.ideas[0];
    if (first === undefined) throw new Error('no idea');
    return itemFromIdea(
      { ...first, ...over },
      { id: 'item' as ContentItemId, by: WORKER, now: NOW, personas },
    );
  };

  it('is a whole set whose brief names the customer group', () => {
    expect(made({ goal: 'line_add', hookType: 'question' })).toMatchObject({
      ok: true,
      value: {
        id: 'item',
        status: 'draft',
        format: 'media_set',
        channel: 'multi',
        audience: 'b2c',
        title: 'เล็บสุภาพไปประชุมได้',
        hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
        hookType: 'question',
        goal: 'line_add',
        personaId: null,
        mediaNotes: 'กลุ่มลูกค้า: คนทำงานออฟฟิศ\n\nคลิปสั้นจากงานจริงสามชุด',
      },
    });
  });

  it('names the persona only while it is still confirmed for that audience', () => {
    const persona = { id: PERSONA, name: 'มด', audience: 'b2c' as const };
    const named = (personas: CustomerGroups['personas']) => {
      const item = made({ personaId: PERSONA }, personas);
      return item.ok && item.value.personaId;
    };
    expect(named([persona])).toBe(PERSONA);
    expect(named([{ ...persona, audience: 'b2b' }])).toBeNull();
    expect(named([])).toBeNull();
  });

  it('always fits the notes, however long the idea is', () => {
    const item = made({ group: 'ก'.repeat(MAX_TITLE_CHARS), brief: 'ข'.repeat(MAX_BRIEF_CHARS) });
    expect(item.ok && charLength(item.value.mediaNotes ?? '')).toBeLessThanOrEqual(
      MAX_MEDIA_NOTES_CHARS,
    );
  });
});
