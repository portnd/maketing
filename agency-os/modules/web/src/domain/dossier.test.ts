import { describe, expect, it } from 'vitest';
import { passingDossierInputs } from '../../test/dossier-fixture.js';
import {
  assembleDossier,
  DOSSIER_CHECKS,
  dossierChecks,
  uncoveredAudiences,
  type DossierCheckId,
  type DossierInputs,
} from './dossier.js';

function failing(inputs: DossierInputs): DossierCheckId[] {
  return dossierChecks(inputs)
    .filter((row) => !row.pass)
    .map((row) => row.id);
}

const base = passingDossierInputs;

describe('dossier checks', () => {
  it('passes every check on a complete dossier, in catalogue order', () => {
    const checks = dossierChecks(base());
    expect(checks.map((row) => row.id)).toEqual(DOSSIER_CHECKS);
    expect(checks.filter((row) => !row.pass)).toEqual([]);
  });

  it('assembles the dossier without the private inputs and says whether it passed', () => {
    const dossier = assembleDossier(base());
    expect(dossier.passed).toBe(true);
    expect(dossier).not.toHaveProperty('evidenceExcerpts');
    expect(dossier).not.toHaveProperty('gapNotes');
    expect(dossier).not.toHaveProperty('healthGuard');
    expect(JSON.stringify(assembleDossier(base()))).toBe(JSON.stringify(dossier));
    expect(assembleDossier({ ...base(), scope: null }).passed).toBe(false);
  });

  it('fails without a research scope, and the persona check with it', () => {
    expect(failing({ ...base(), scope: null })).toEqual([
      'scope_complete',
      'personas_per_audience',
    ]);
  });

  it('needs 30 evidence rows from 4 source types', () => {
    const inputs = base();
    expect(failing({ ...inputs, evidence: { ...inputs.evidence, total: 29 } })).toEqual([
      'evidence_volume',
    ]);
    expect(
      failing({
        ...inputs,
        evidence: {
          total: 40,
          bySourceType: [
            ...inputs.evidence.bySourceType.slice(0, 3),
            { sourceType: 'ga4', count: 0 },
          ],
        },
      }),
    ).toEqual(['evidence_volume']);
  });

  it('needs every finding a persona uses to be supported, and at least one', () => {
    const inputs = base();
    const [first, ...rest] = inputs.findings;
    if (first === undefined) throw new Error('fixture');
    expect(failing({ ...inputs, findings: [{ ...first, strength: 'weak' }, ...rest] })).toEqual([
      'findings_supported',
    ]);
    const unused = { ...first, id: 'unused', strength: 'weak' as const };
    expect(failing({ ...inputs, findings: [...inputs.findings, unused] })).toEqual([]);
    expect(
      failing({ ...inputs, personas: inputs.personas.map((p) => ({ ...p, findingIds: [] })) }),
    ).toEqual(['findings_supported']);
  });

  it('ignores rejected and retired personas for findings and health', () => {
    const inputs = base();
    const retired = {
      ...inputs.personas[0],
      id: 'retired',
      status: 'retired' as const,
      name: 'คนนอนไม่หลับ',
      findingIds: ['missing'],
    } as DossierInputs['personas'][number];
    expect(failing({ ...inputs, personas: [...inputs.personas, retired] })).toEqual([]);
  });

  it('needs a confirmed persona for every targeted audience; stale does not count', () => {
    const inputs = base();
    const [b2c, b2b] = inputs.personas;
    if (b2c === undefined || b2b === undefined) throw new Error('fixture');
    const checks = dossierChecks({ ...inputs, personas: [b2c, { ...b2b, status: 'stale' }] });
    expect(checks.find((row) => row.id === 'personas_per_audience')).toMatchObject({
      pass: false,
      reason: 'No confirmed persona for: b2b',
      detail: { missing: 'b2b' },
    });
    expect(
      uncoveredAudiences(inputs.scope?.audiences ?? [], [
        { audience: 'b2c', status: 'pending_confirmation' },
      ]),
    ).toEqual(['b2c', 'b2b']);
  });

  it('needs 150 keywords', () => {
    const inputs = base();
    expect(failing({ ...inputs, keywords: inputs.keywords.slice(1) })).toEqual([
      'keyword_universe',
    ]);
  });

  it('needs 5 competitors with recorded topics', () => {
    const inputs = base();
    expect(
      failing({
        ...inputs,
        competitors: inputs.competitors.map((row, n) => (n === 0 ? { ...row, gaps: 0 } : row)),
      }),
    ).toEqual(['competitor_gaps']);
  });

  it('needs 20 active opportunities scoring above zero, each citing evidence and keywords', () => {
    const inputs = base();
    const [first, ...rest] = inputs.opportunities;
    if (first === undefined) throw new Error('fixture');
    expect(
      failing({
        ...inputs,
        opportunities: [{ ...first, scoring: { ...first.scoring, score: 0 } }, ...rest],
      }),
    ).toEqual(['opportunities_ranked']);
    expect(
      failing({ ...inputs, opportunities: [{ ...first, status: 'excluded' }, ...rest] }),
    ).toEqual(['opportunities_ranked']);
    expect(failing({ ...inputs, opportunities: [{ ...first, evidenceIds: [] }, ...rest] })).toEqual(
      ['opportunities_cited'],
    );
    expect(failing({ ...inputs, opportunities: [] })).toEqual([
      'opportunities_ranked',
      'opportunities_cited',
    ]);
  });

  it('needs 20 answered GEO questions across 2 assistants, and a captured baseline', () => {
    const inputs = base();
    expect(failing({ ...inputs, geo: { ...inputs.geo, baseline: null } })).toEqual([
      'geo_baseline',
    ]);
    expect(
      failing({
        ...inputs,
        geo: { ...inputs.geo, summary: { ...inputs.geo.summary, assistantsCovered: 1 } },
      }),
    ).toEqual(['geo_baseline']);
    expect(
      failing({
        ...inputs,
        geo: { ...inputs.geo, summary: { ...inputs.geo.summary, answeredQuestions: 19 } },
      }),
    ).toEqual(['geo_baseline']);
  });

  it('needs a performance run, a waiver or no current site', () => {
    const inputs = base();
    const noRun = { ...inputs, performance: { run: null, waiver: null } };
    expect(failing(noRun)).toEqual(['performance_baseline']);
    expect(failing({ ...noRun, performance: { run: null, waiver: 'ลูกค้ายังไม่ให้วัดเว็บเดิม' } })).toEqual(
      [],
    );
    const scope = inputs.scope;
    if (scope === null) throw new Error('fixture');
    expect(failing({ ...noRun, scope: { ...scope, currentSiteUrl: null } })).toEqual([]);
  });

  it('finds health-condition segmentation in personas, findings, the scope and active topics', () => {
    const inputs = base();
    const scope = inputs.scope;
    const [persona, ...personas] = inputs.personas;
    const [finding, ...findings] = inputs.findings;
    const [topic, ...topics] = inputs.opportunities;
    if (scope === null || persona === undefined || finding === undefined || topic === undefined) {
      throw new Error('fixture');
    }
    const health = (changed: DossierInputs) =>
      dossierChecks(changed).find((row) => row.id === 'no_health_segmentation');
    expect(
      health({ ...inputs, personas: [{ ...persona, cta: 'แก้นอนไม่หลับ' }, ...personas] }),
    ).toMatchObject({
      pass: false,
      detail: { places: 1 },
    });
    expect(
      health({
        ...inputs,
        findings: [{ ...finding, statement: 'people with insomnia' }, ...findings],
      })?.pass,
    ).toBe(false);
    expect(
      health({
        ...inputs,
        scope: {
          ...scope,
          audiences: [{ ...scope.audiences[0], description: 'ผู้ป่วยซึมเศร้า' } as never],
        },
      })?.pass,
    ).toBe(false);
    expect(
      health({ ...inputs, opportunities: [{ ...topic, angle: 'for depression' }, ...topics] })
        ?.pass,
    ).toBe(false);
    expect(
      health({
        ...inputs,
        opportunities: [{ ...topic, title: 'insomnia', status: 'excluded' }, ...topics],
      })?.pass,
    ).toBe(true);
  });

  it('passes the health check as not applicable without the health_wellness pack (ADR 0049)', () => {
    const inputs = base();
    const [persona, ...personas] = inputs.personas;
    if (persona === undefined) throw new Error('fixture');
    const checks = dossierChecks({
      ...inputs,
      healthGuard: false,
      personas: [{ ...persona, cta: 'แก้นอนไม่หลับ' }, ...personas],
    });
    expect(checks.map((row) => row.id)).toEqual(dossierChecks(inputs).map((row) => row.id));
    expect(checks.find((row) => row.id === 'no_health_segmentation')).toEqual({
      id: 'no_health_segmentation',
      pass: true,
      reason: 'Not applicable: the brand has no health_wellness claim pack',
      detail: { places: 0 },
    });
  });

  it('flags evidence or gap notes that still point at a person', () => {
    const inputs = base();
    expect(failing({ ...inputs, evidenceExcerpts: ['ตามที่ @somchai บอก'] })).toEqual([
      'no_personal_data',
    ]);
    expect(failing({ ...inputs, gapNotes: ['https://facebook.com/profile.php?id=1'] })).toEqual([
      'no_personal_data',
    ]);
  });
});
