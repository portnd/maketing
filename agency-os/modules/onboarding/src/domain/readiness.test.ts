import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assessReadiness,
  deriveStatus,
  engineReadiness,
  isSatisfied,
  readinessScore,
  requirementReadiness,
  STATUSES,
  type AutoFacts,
  type ConnectionFact,
  type RecordedStatus,
  type RequirementStatus,
  type Scorable,
} from './readiness.js';
import { ENGINES, LEVELS, REQUIREMENTS, findRequirement, type Requirement } from './registry.js';

const NO_FACTS: AutoFacts = {
  businessModel: null,
  claimPacks: [],
  documents: {},
  approvedProfileVersion: null,
  connections: [],
  research: { stage: null, approvedDossierVersion: null },
  localSearch: { locations: 0, managerAccess: 0, verified: 0 },
};
const AT = new Date('2026-12-02T03:00:00.000Z');

/** Applicable statuses in the order a requirement moves through them. */
const PROGRESS: readonly RequirementStatus[] = ['missing', 'requested', 'provided', 'verified'];

const level = fc.constantFrom(...LEVELS);
const status = fc.constantFrom(...STATUSES);
const item = fc.record({ level, status });
const items = fc.array(item, { maxLength: 40 });

function requirement(key: string): Requirement {
  const found = findRequirement(key);
  if (found === undefined) throw new Error(`no requirement ${key}`);
  return found;
}

const recorded = (key: string, overrides: Partial<RecordedStatus> = {}): RecordedStatus => ({
  key,
  status: 'requested',
  owner: 'client',
  note: null,
  evidenceUrl: null,
  updatedAt: AT,
  ...overrides,
});

describe('readinessScore', () => {
  it('is an integer from 0 to 100 for any mix of requirements', () => {
    fc.assert(
      fc.property(items, (list) => {
        const score = readinessScore(list);
        expect(Number.isInteger(score)).toBe(true);
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }),
    );
  });

  it('never drops when one requirement moves forward', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ level, status: fc.constantFrom(...PROGRESS) }), { minLength: 1 }),
        fc.nat(),
        (list, pick) => {
          const index = pick % list.length;
          const current = list[index];
          if (current === undefined) return;
          const next = PROGRESS[PROGRESS.indexOf(current.status) + 1];
          if (next === undefined) return;
          const advanced = list.map((entry, i) =>
            i === index ? { ...entry, status: next } : entry,
          );
          expect(readinessScore(advanced)).toBeGreaterThanOrEqual(readinessScore(list));
        },
      ),
    );
  });

  it('weighs a blocker at least as much as an important item, and that over a nice-to-have', () => {
    fc.assert(
      fc.property(items, fc.constantFrom<RequirementStatus>('provided', 'verified'), (rest, to) => {
        const base: Scorable[] = [
          ...rest,
          { level: 'blocker', status: 'missing' },
          { level: 'important', status: 'missing' },
          { level: 'nice_to_have', status: 'missing' },
        ];
        const raise = (target: Scorable['level']) => {
          let done = false;
          return base.map((entry) => {
            if (!done && entry.level === target && entry.status === 'missing') {
              done = true;
              return { ...entry, status: to };
            }
            return entry;
          });
        };
        const blocker = readinessScore(raise('blocker'));
        const important = readinessScore(raise('important'));
        const nice = readinessScore(raise('nice_to_have'));
        expect(blocker).toBeGreaterThanOrEqual(important);
        expect(important).toBeGreaterThanOrEqual(nice);
      }),
    );
  });

  it('reaches 100 only when everything that applies is verified', () => {
    fc.assert(
      fc.property(items, (list) => {
        const allVerified = list.every((entry) =>
          ['verified', 'not_applicable'].includes(entry.status),
        );
        expect(readinessScore(list) === 100).toBe(allVerified);
      }),
    );
  });

  it('is 0 while nothing applicable has been received', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ level, status: fc.constantFrom<RequirementStatus>('missing', 'requested') }),
          {
            minLength: 1,
          },
        ),
        (list) => {
          expect(readinessScore(list)).toBe(0);
        },
      ),
    );
  });

  it('ignores requirements that do not apply', () => {
    fc.assert(
      fc.property(items, level, (list, extra) => {
        expect(readinessScore([...list, { level: extra, status: 'not_applicable' }])).toBe(
          readinessScore(list),
        );
      }),
    );
  });

  it('follows the documented formula', () => {
    // (5×100 + 3×80 + 1×0) / (5 + 3 + 1) = 740 / 9 = 82.2 → 82
    expect(
      readinessScore([
        { level: 'blocker', status: 'verified' },
        { level: 'important', status: 'provided' },
        { level: 'nice_to_have', status: 'requested' },
      ]),
    ).toBe(82);
    // (5×80) / 5 = 80; a provided blocker alone is not "done" in the score.
    expect(readinessScore([{ level: 'blocker', status: 'provided' }])).toBe(80);
    expect(readinessScore([])).toBe(100);
    expect(readinessScore([{ level: 'blocker', status: 'not_applicable' }])).toBe(100);
  });
});

describe('isSatisfied', () => {
  it.each([
    ['missing', false],
    ['requested', false],
    ['provided', true],
    ['verified', true],
    ['not_applicable', true],
  ] as const)('%s → %s', (value, expected) => {
    expect(isSatisfied(value)).toBe(expected);
  });
});

describe('deriveStatus', () => {
  const connection = (overrides: Partial<ConnectionFact>): ConnectionFact => ({
    provider: 'ga4',
    status: 'active',
    syncedThrough: null,
    ...overrides,
  });
  const ga4 = { kind: 'connection', provider: 'ga4' } as const;

  it('counts stored documents of the kind', () => {
    const fact = { kind: 'documents', documentKind: 'faq' } as const;
    expect(deriveStatus(fact, { ...NO_FACTS, documents: { faq: 3 } })).toEqual({
      status: 'verified',
      note: 'พบเอกสาร 3 ฉบับ',
    });
    expect(deriveStatus(fact, { ...NO_FACTS, documents: { faq: 0, website: 2 } })).toEqual({
      status: 'missing',
      note: null,
    });
    expect(deriveStatus(fact, NO_FACTS)).toEqual({ status: 'missing', note: null });
  });

  it('reads the brand research: approved is verified, submitted waits, collecting is missing', () => {
    const fact = { kind: 'research_approved' } as const;
    const research = (
      stage: AutoFacts['research']['stage'],
      approvedDossierVersion: number | null = null,
    ) => deriveStatus(fact, { ...NO_FACTS, research: { stage, approvedDossierVersion } });
    expect(research('approved', 2)).toEqual({
      status: 'verified',
      note: 'อนุมัติแล้ว (Research Dossier เวอร์ชัน 2)',
    });
    expect(research('approved')).toEqual({ status: 'missing', note: null });
    expect(research('submitted')).toEqual({
      status: 'requested',
      note: 'ส่ง Research Dossier ขออนุมัติแล้ว รอการตัดสิน',
    });
    expect(research('collecting')).toEqual({ status: 'missing', note: 'กำลังเก็บข้อมูลวิจัย' });
    expect(research(null)).toEqual({ status: 'missing', note: null });
  });

  it('reads the Google Business Profile listings: one managed or verified listing is enough', () => {
    const listings = (locations: number, managerAccess: number, verified: number) => ({
      ...NO_FACTS,
      localSearch: { locations, managerAccess, verified },
    });
    const manager = { kind: 'gbp_manager_access' } as const;
    const verifiedFact = { kind: 'gbp_location_verified' } as const;
    expect(deriveStatus(manager, NO_FACTS)).toEqual({ status: 'missing', note: null });
    expect(deriveStatus(verifiedFact, NO_FACTS)).toEqual({ status: 'missing', note: null });
    expect(deriveStatus(manager, listings(2, 0, 2))).toEqual({
      status: 'missing',
      note: 'บันทึกโปรไฟล์ไว้ 2 แห่ง เอเจนซี่ยังไม่ได้เป็น manager',
    });
    expect(deriveStatus(manager, listings(2, 1, 0))).toEqual({
      status: 'verified',
      note: 'เอเจนซี่เป็น manager แล้ว 1 จาก 2 แห่ง',
    });
    expect(deriveStatus(verifiedFact, listings(2, 1, 0))).toEqual({
      status: 'missing',
      note: 'บันทึกโปรไฟล์ไว้ 2 แห่ง Google ยังไม่ยืนยัน',
    });
    expect(deriveStatus(verifiedFact, listings(3, 0, 3))).toEqual({
      status: 'verified',
      note: 'Google ยืนยันแล้ว 3 จาก 3 แห่ง',
    });
  });

  it('treats an approved profile as verified: a person approved it', () => {
    const fact = { kind: 'approved_profile' } as const;
    expect(deriveStatus(fact, { ...NO_FACTS, approvedProfileVersion: 2 })).toEqual({
      status: 'verified',
      note: 'อนุมัติแล้ว (เวอร์ชัน 2)',
    });
    expect(deriveStatus(fact, NO_FACTS)).toEqual({ status: 'missing', note: null });
  });

  it.each([
    [connection({ syncedThrough: '2026-11-28' }), 'verified', 'เชื่อมแล้ว มีข้อมูลถึง 2026-11-28'],
    [connection({}), 'provided', 'เชื่อมแล้ว รอดึงข้อมูลครั้งแรก'],
    [
      connection({ status: 'paused', syncedThrough: '2026-11-28' }),
      'provided',
      'เชื่อมแล้ว แต่หยุดดึงข้อมูลไว้',
    ],
    [connection({ status: 'needs_attention' }), 'missing', 'สิทธิ์เข้าถึงมีปัญหา ต้องให้ลูกค้าแก้'],
    [connection({ status: 'revoked' }), 'missing', 'ลูกค้าถอนสิทธิ์แล้ว'],
  ] as const)('reads a %o connection as %s', (fact, expected, note) => {
    expect(deriveStatus(ga4, { ...NO_FACTS, connections: [fact] })).toEqual({
      status: expected,
      note,
    });
  });

  it('takes the best connection of the provider and ignores other providers', () => {
    const facts: AutoFacts = {
      ...NO_FACTS,
      connections: [
        connection({ status: 'revoked' }),
        connection({ provider: 'search_console', syncedThrough: '2026-11-30' }),
        connection({ syncedThrough: '2026-11-20' }),
        connection({ status: 'needs_attention' }),
      ],
    };
    expect(deriveStatus(ga4, facts)).toEqual({
      status: 'verified',
      note: 'เชื่อมแล้ว มีข้อมูลถึง 2026-11-20',
    });
    expect(deriveStatus({ kind: 'connection', provider: 'meta_ads' }, facts)).toEqual({
      status: 'missing',
      note: null,
    });
  });
});

describe('requirementReadiness', () => {
  it('derives an automatic requirement and ignores anything recorded for it', () => {
    const view = requirementReadiness(
      requirement('brand_brain.faq'),
      recorded('brand_brain.faq', { status: 'verified', note: 'x' }),
      { ...NO_FACTS, documents: { faq: 1 } },
    );
    expect(view).toEqual({
      key: 'brand_brain.faq',
      engine: 'brand_brain',
      label: 'คำถามที่พบบ่อย (FAQ)',
      howToObtain: 'ลูกค้าส่งคำถามที่เจอบ่อย หรือรวบรวมจากแชตและเว็บไซต์',
      level: 'important',
      source: 'auto',
      status: 'verified',
      owner: 'client',
      note: 'พบเอกสาร 1 ฉบับ',
      evidenceUrl: null,
      updatedAt: null,
    });
  });

  it('shows a manual requirement as recorded', () => {
    const view = requirementReadiness(
      requirement('media.meta_pixel_capi'),
      recorded('media.meta_pixel_capi', {
        status: 'verified',
        owner: 'client',
        note: 'ตรวจใน Events Manager แล้ว',
        evidenceUrl: 'https://business.facebook.com/events_manager2/',
      }),
      NO_FACTS,
    );
    expect(view).toMatchObject({
      source: 'manual',
      status: 'verified',
      owner: 'client',
      note: 'ตรวจใน Events Manager แล้ว',
      evidenceUrl: 'https://business.facebook.com/events_manager2/',
      updatedAt: AT,
    });
  });

  it('shows an unrecorded manual requirement as missing, with its default owner', () => {
    expect(
      requirementReadiness(requirement('media.meta_pixel_capi'), undefined, NO_FACTS),
    ).toMatchObject({
      status: 'missing',
      owner: 'agency',
      note: null,
      evidenceUrl: null,
      updatedAt: null,
    });
  });
});

describe('engineReadiness', () => {
  const report = (statuses: Readonly<Record<string, RequirementStatus>>) =>
    REQUIREMENTS.filter((r) => r.source === 'manual').map((r) => {
      const status = statuses[r.key];
      return requirementReadiness(
        r,
        status === undefined ? undefined : recorded(r.key, { status }),
        NO_FACTS,
      );
    });

  it('is ready only when every blocker is provided, verified or not applicable', () => {
    const open = engineReadiness('media', report({}));
    expect(open).toMatchObject({
      engine: 'media',
      label: 'โฆษณา (Media)',
      ready: false,
      score: 0,
      openBlockers: [
        'media.business_manager_partner',
        'media.ad_payment_method',
        'media.approved_budget',
        'media.meta_pixel_capi',
      ],
    });
    const done = engineReadiness(
      'media',
      report({
        'media.business_manager_partner': 'verified',
        'media.ad_payment_method': 'provided',
        'media.approved_budget': 'not_applicable',
        'media.meta_pixel_capi': 'verified',
      }),
    );
    expect(done).toMatchObject({ ready: true, openBlockers: [] });
  });

  it('is not held back by items that are not blockers', () => {
    const booking = engineReadiness(
      'booking',
      report({
        'booking.services': 'verified',
        'booking.providers': 'verified',
        'booking.availability': 'verified',
        'booking.service_area': 'missing',
      }),
    );
    expect(booking.ready).toBe(true);
    expect(booking.score).toBeLessThan(100);
  });

  it('is ready with nothing to do', () => {
    expect(engineReadiness('reporting', [])).toMatchObject({ ready: true, score: 100 });
  });
});

describe('assessReadiness', () => {
  it('reports every requirement in registry order and every engine', () => {
    const result = assessReadiness(REQUIREMENTS, [], NO_FACTS);
    expect(result.requirements.map((r) => r.key)).toEqual(REQUIREMENTS.map((r) => r.key));
    expect(result.engines.map((e) => e.engine)).toEqual([...ENGINES]);
    expect(result.engines.every((e) => !e.ready)).toBe(true);
    expect(result.score).toBe(0);
    expect(result.businessModel).toBeNull();
    expect(result.claimPacks).toEqual(['health_wellness']);
    expect(result.engineOrder).toEqual([...ENGINES]);
  });

  it('follows the business-model playbook: its requirements and its engine order', () => {
    const result = assessReadiness(REQUIREMENTS, [], {
      ...NO_FACTS,
      businessModel: 'quote_project',
      claimPacks: ['financial_return'],
    });
    expect(result.businessModel).toBe('quote_project');
    expect(result.claimPacks).toEqual(['financial_return']);
    expect(result.engineOrder).toEqual([
      'brand_brain',
      'compliance',
      'research',
      'content',
      'conversation',
      'pipeline',
      'local_search',
      'web',
      'reporting',
      'media',
    ]);
    expect(result.engines.map((e) => e.engine)).toEqual(result.engineOrder);
    const keys = result.requirements.map((r) => r.key);
    expect(keys).toContain('pipeline.lead_handler');
    expect(keys).toContain('local_search.google_business_profile_manager');
    expect(keys.some((key) => key.startsWith('booking.'))).toBe(false);
  });

  it('leaves out engines with nothing that applies, and their requirements', () => {
    const result = assessReadiness(REQUIREMENTS, [], { ...NO_FACTS, businessModel: 'ecommerce' });
    expect(result.engineOrder).toEqual([
      'brand_brain',
      'compliance',
      'research',
      'web',
      'content',
      'reporting',
      'media',
      'conversation',
    ]);
    const keys = result.requirements.map((r) => r.key);
    expect(keys.some((key) => /^(booking|pipeline|local_search)\./.test(key))).toBe(false);
    const b2b = assessReadiness(
      REQUIREMENTS.filter((r) => r.engine !== 'web'),
      [],
      { ...NO_FACTS, businessModel: 'b2b_sales' },
    );
    expect(b2b.engineOrder).toEqual([
      'brand_brain',
      'compliance',
      'research',
      'pipeline',
      'content',
      'reporting',
      'media',
    ]);
    expect(b2b.requirements.some((r) => r.engine === 'conversation')).toBe(false);
  });

  it('combines recorded statuses with derived facts', () => {
    const result = assessReadiness(
      REQUIREMENTS,
      [
        recorded('conversation.line_oa_messaging_api', { status: 'verified', note: 'ok' }),
        // A row for a key that is no longer manual is ignored.
        recorded('brand_brain.services_pricing', { status: 'verified', note: 'stale' }),
      ],
      {
        businessModel: null,
        claimPacks: [],
        documents: { service_doc: 2 },
        approvedProfileVersion: 1,
        connections: [
          { provider: 'search_console', status: 'active', syncedThrough: '2026-11-28' },
          { provider: 'ga4', status: 'active', syncedThrough: null },
        ],
        research: { stage: 'submitted', approvedDossierVersion: null },
        localSearch: { locations: 1, managerAccess: 1, verified: 0 },
      },
    );
    const byKey = Object.fromEntries(result.requirements.map((r) => [r.key, r.status]));
    expect(byKey).toMatchObject({
      'brand_brain.services_pricing': 'verified',
      'brand_brain.approved_profile': 'verified',
      'reporting.search_console': 'verified',
      'reporting.ga4': 'provided',
      'conversation.line_oa_messaging_api': 'verified',
      'research.dossier_approved': 'requested',
    });
    const engines = Object.fromEntries(result.engines.map((e) => [e.engine, e.ready]));
    expect(engines).toMatchObject({
      research: false,
      brand_brain: true,
      reporting: true,
      conversation: true,
      media: false,
    });
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThan(100);
  });

  it('scores 100 when every requirement is verified or does not apply', () => {
    const everything = REQUIREMENTS.filter((r) => r.source === 'manual').map((r) =>
      recorded(r.key, {
        status: r.level === 'blocker' ? 'verified' : 'not_applicable',
        note: 'ok',
      }),
    );
    const result = assessReadiness(REQUIREMENTS, everything, {
      businessModel: null,
      claimPacks: [],
      documents: { service_doc: 1, website: 1, faq: 1, policy: 1, testimonial: 1 },
      approvedProfileVersion: 3,
      connections: [
        { provider: 'search_console', status: 'active', syncedThrough: '2026-11-28' },
        { provider: 'ga4', status: 'active', syncedThrough: '2026-11-28' },
        { provider: 'meta_ads', status: 'active', syncedThrough: '2026-11-28' },
      ],
      research: { stage: 'approved', approvedDossierVersion: 1 },
      localSearch: { locations: 2, managerAccess: 1, verified: 2 },
    });
    expect(result.engines.every((e) => e.ready)).toBe(true);
    expect(result.score).toBe(100);
  });
});
