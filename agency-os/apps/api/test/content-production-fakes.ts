import { ok, type AppError } from '@agency-os/kernel';
import type {
  ContentIdeasPort,
  ContentProductionPort,
  IdeaBoardDto,
  ProductionJobDto,
} from '../src/ports.js';

export const JOB_1 = '00000000-0000-7000-8000-0000000000d1';

export const productionJobDto = (overrides: Partial<ProductionJobDto> = {}): ProductionJobDto => ({
  id: JOB_1,
  brandId: '00000000-0000-7000-8000-0000000000b1',
  itemId: '00000000-0000-7000-8000-0000000000c1',
  kind: 'fix',
  status: 'working',
  attempt: 1,
  note: 'ตัดคลิป',
  steps: [{ at: '2026-12-18T03:20:00.000Z', note: 'ตัดคลิป' }],
  requestedAt: '2026-12-18T03:00:00.000Z',
  takenAt: '2026-12-18T03:10:00.000Z',
  ...overrides,
});

/** An order for ideas: it has no item. */
export function ideasJobDto(overrides: Partial<ProductionJobDto> = {}): ProductionJobDto {
  const { itemId: _none, ...job } = productionJobDto({ kind: 'ideas', ...overrides });
  return job;
}

export const IDEA_1 = '00000000-0000-7000-8000-0000000000e1';

export const ideaBoardDto = (): IdeaBoardDto => ({
  batch: {
    id: '00000000-0000-7000-8000-0000000000e0',
    createdAt: '2026-12-18T02:00:00.000Z',
    learned: { worked: ['คลิปก่อนและหลัง'], notWorked: [], gaps: ['ยังไม่มีข้อมูลโฆษณา'] },
    groups: [
      {
        name: 'คนทำงานออฟฟิศ',
        ideas: [
          {
            id: IDEA_1,
            audience: 'b2c',
            title: 'เล็บสุภาพไปประชุมได้',
            hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
            reason: 'โพสต์เล็บเรียบได้คนทักมากกว่า',
            brief: 'คลิปสั้นจากงานจริงสามชุด',
            sources: ['https://example.com/post'],
          },
        ],
      },
    ],
  },
  research: ideasJobDto({ status: 'done' }),
});

/** Scripted ideas that record their calls; `next` fails the next call once. */
export function fakeContentIdeas() {
  const port = {
    calls: [] as { method: keyof ContentIdeasPort; args: unknown[] }[],
    next: undefined as { ok: false; error: AppError } | undefined,
    found: ideaBoardDto(),
  };
  const answer = <T>(method: keyof ContentIdeasPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: ContentIdeasPort = {
    board: (...args) => answer('board', args, port.found),
    research: (...args) => answer('research', args, ideasJobDto()),
    cancelResearch: (...args) =>
      answer('cancelResearch', args, ideasJobDto({ status: 'cancelled' })),
    save: (...args) => answer('save', args, { saved: 3 }),
    order: (...args) => answer('order', args, [productionJobDto({ kind: 'make' })]),
  };
  return Object.assign(port, methods);
}

/** A scripted production queue that records its calls; `next` fails the next call once. */
export function fakeContentProduction() {
  const port = {
    calls: [] as { method: keyof ContentProductionPort; args: unknown[] }[],
    next: undefined as { ok: false; error: AppError } | undefined,
    /** What `state` and `take` find. */
    job: productionJobDto() as ProductionJobDto | null,
  };
  const answer = <T>(method: keyof ContentProductionPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: ContentProductionPort = {
    queue: (...args) => answer('queue', args, [productionJobDto()]),
    state: (...args) => answer('state', args, port.job),
    order: (...args) => answer('order', args, productionJobDto()),
    cancel: (...args) => answer('cancel', args, productionJobDto({ status: 'cancelled' })),
    take: (...args) => answer('take', args, port.job),
    report: (...args) => answer('report', args, productionJobDto()),
  };
  return Object.assign(port, methods);
}
