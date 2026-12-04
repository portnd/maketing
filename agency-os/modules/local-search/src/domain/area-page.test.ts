import { PLAYBOOKS } from '@agency-os/onboarding/contract';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  areaKey,
  keywordsForArea,
  MAX_AREA_CHARS,
  MAX_AREA_KEYWORDS,
  MAX_AREAS_PER_RUN,
  MAX_IDEA_NOTES_CHARS,
  MAX_IDEA_TITLE_CHARS,
  planAreaPages,
} from './area-page.js';

const SOLAR = PLAYBOOKS.quote_project;

describe('areaKey', () => {
  it('lower-cases, drops spaces and an administrative prefix', () => {
    expect(areaKey('จังหวัดลำปาง')).toBe('ลำปาง');
    expect(areaKey(' อ. เมือง ลำปาง ')).toBe('เมืองลำปาง');
    expect(areaKey('เขตบางรัก')).toBe('บางรัก');
    expect(areaKey('Chiang  Mai')).toBe('chiangmai');
    expect(areaKey('ต.')).toBe('ต.');
    expect(areaKey('   ')).toBe('');
  });

  it('gives the same key with or without the prefix and spacing', () => {
    const thai = fc.array(fc.constantFrom(...Array.from('กขงจฉชซบปพมยรลวสหอ')), {
      minLength: 1,
      maxLength: 8,
    });
    fc.assert(
      fc.property(
        thai,
        fc.constantFrom('จังหวัด', 'อำเภอ', 'ตำบล', 'แขวง', 'เขต'),
        (chars, prefix) => {
          const name = chars.join('');
          expect(areaKey(`${prefix}${name}`)).toBe(areaKey(name));
          expect(areaKey(` ${chars.join(' ')} `)).toBe(areaKey(name));
        },
      ),
    );
  });
});

describe('keywordsForArea', () => {
  it('keeps research keywords naming the area, in their order, once each', () => {
    expect(
      keywordsForArea('จังหวัดลำปาง', [
        'ติดตั้งโซลาร์เซลล์ ลำปาง',
        'โซลาร์เซลล์ราคา',
        'ติดตั้ง  โซลาร์เซลล์ลำปาง',
        'ลำปาง โซลาร์   รูฟท็อป',
        'โซลาร์ เชียงใหม่',
      ]),
    ).toEqual(['ติดตั้งโซลาร์เซลล์ ลำปาง', 'ลำปาง โซลาร์ รูฟท็อป']);
  });

  it('matches regardless of case and gives nothing for a blank area', () => {
    expect(keywordsForArea('Lampang', ['solar LAMPANG'])).toEqual(['solar LAMPANG']);
    expect(keywordsForArea(' ', ['anything'])).toEqual([]);
  });

  it('stops at the keyword limit', () => {
    const queries = Array.from({ length: MAX_AREA_KEYWORDS + 5 }, (_, i) => `ลำปาง ${String(i)}`);
    const kept = keywordsForArea('ลำปาง', queries);
    expect(kept).toHaveLength(MAX_AREA_KEYWORDS);
    expect(kept.at(-1)).toBe(`ลำปาง ${String(MAX_AREA_KEYWORDS - 1)}`);
  });
});

describe('planAreaPages', () => {
  it('plans one consumer idea per searched area with the playbook goal and call to action', () => {
    const plan = planAreaPages({
      serviceAreas: ['ลำปาง', 'จังหวัดลำปาง', 'ลำพูน', 'เชียงใหม่', '  '],
      keywordQueries: ['ติดตั้งโซลาร์เซลล์ ลำปาง', 'โซลาร์ ลำปาง ราคา', 'โซลาร์เซลล์ ลำพูน'],
      plannedKeys: new Set(['ลำพูน']),
      playbook: SOLAR,
    });
    expect(plan.skipped).toEqual([
      { area: 'ลำพูน', reason: 'already_planned' },
      { area: 'เชียงใหม่', reason: 'no_keyword' },
    ]);
    expect(plan.ideas).toHaveLength(1);
    const idea = plan.ideas[0];
    expect(idea).toMatchObject({
      area: 'ลำปาง',
      areaKey: 'ลำปาง',
      keywords: ['ติดตั้งโซลาร์เซลล์ ลำปาง', 'โซลาร์ ลำปาง ราคา'],
      title: 'ติดตั้งโซลาร์เซลล์ ลำปาง — หน้าบริการพื้นที่ลำปาง',
      audience: 'b2c',
      goal: 'quote_request',
    });
    expect(idea?.notes).toBe(
      [
        'Service-area page for ลำปาง (Local Search, ADR 0050), from the brand research keywords: ติดตั้งโซลาร์เซลล์ ลำปาง, โซลาร์ ลำปาง ราคา.',
        'Write it for people in this area: local proof (work done nearby, travel coverage, local FAQs, how to find or reach the brand), never a copy of another area page with the town swapped (Google treats that as a doorway page).',
        'Only facts and claims from the approved Brand Profile.',
        `Call to action: ${SOLAR.ctaWording.quote_request ?? ''}`,
      ].join('\n'),
    );
  });

  it('speaks to companies when the brand serves no consumers, without a call to action it lacks', () => {
    const plan = planAreaPages({
      serviceAreas: ['Rayong'],
      keywordQueries: ['factory solar rayong'],
      plannedKeys: new Set(),
      playbook: { defaultConversion: { b2c: undefined, b2b: 'b2b_quote' }, ctaWording: {} },
    });
    expect(plan.ideas[0]).toMatchObject({ audience: 'b2b', goal: 'b2b_quote' });
    expect(plan.ideas[0]?.notes).not.toContain('Call to action');
  });

  it('plans nothing when the playbook has no lead conversion', () => {
    const plan = planAreaPages({
      serviceAreas: ['Rayong'],
      keywordQueries: ['solar rayong'],
      plannedKeys: new Set(),
      playbook: { defaultConversion: { b2c: undefined, b2b: undefined }, ctaWording: {} },
    });
    expect(plan).toEqual({ ideas: [], skipped: [{ area: 'Rayong', reason: 'no_keyword' }] });
  });

  it('stops at the per-run limit and lists the rest as over the limit', () => {
    const areas = Array.from({ length: MAX_AREAS_PER_RUN + 2 }, (_, i) => `area${String(i)}x`);
    const plan = planAreaPages({
      serviceAreas: areas,
      keywordQueries: areas.map((area) => `solar ${area}`),
      plannedKeys: new Set(),
      playbook: SOLAR,
    });
    expect(plan.ideas).toHaveLength(MAX_AREAS_PER_RUN);
    expect(plan.skipped).toEqual([
      { area: areas[MAX_AREAS_PER_RUN], reason: 'over_limit' },
      { area: areas[MAX_AREAS_PER_RUN + 1], reason: 'over_limit' },
    ]);
  });

  it('clips the area, the title and the notes to their limits', () => {
    const area = 'ก'.repeat(MAX_AREA_CHARS + 50);
    const keyword = 'ก'.repeat(MAX_AREA_CHARS + 100);
    const plan = planAreaPages({
      serviceAreas: [area],
      keywordQueries: Array.from({ length: 30 }, (_, i) => `${keyword}${String(i)}`),
      plannedKeys: new Set(),
      playbook: SOLAR,
    });
    const idea = plan.ideas[0];
    expect(Array.from(idea?.area ?? '')).toHaveLength(MAX_AREA_CHARS);
    expect(Array.from(idea?.title ?? '')).toHaveLength(MAX_IDEA_TITLE_CHARS);
    expect(Array.from(idea?.notes ?? '')).toHaveLength(MAX_IDEA_NOTES_CHARS);
  });

  it('never plans an area twice or one already planned', () => {
    const area = fc.constantFrom('ลำปาง', 'จังหวัดลำปาง', 'ลำพูน', 'อ.เมือง', 'แพร่', ' แพร่ ');
    fc.assert(
      fc.property(
        fc.array(area, { maxLength: 10 }),
        fc.array(area, { maxLength: 3 }),
        (areas, planned) => {
          const plannedKeys = new Set(planned.map(areaKey));
          const plan = planAreaPages({
            serviceAreas: areas,
            keywordQueries: ['โซลาร์ ลำปาง', 'โซลาร์ ลำพูน', 'โซลาร์ แพร่', 'เมือง'],
            plannedKeys,
            playbook: SOLAR,
          });
          const keys = plan.ideas.map((idea) => idea.areaKey);
          expect(new Set(keys).size).toBe(keys.length);
          for (const key of keys) expect(plannedKeys.has(key)).toBe(false);
        },
      ),
    );
  });
});
