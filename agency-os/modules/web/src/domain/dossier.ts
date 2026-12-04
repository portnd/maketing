import {
  findHealthTerms,
  residualPersonalMarker,
  type PersonaStatus,
} from '@agency-os/insight/contract';
import type { Baseline, BriefAudience } from './brief.js';
import type { Audience, Intent, Language } from './common.js';
import type { GapRow } from './competitor.js';
import type { GeoComparison, GeoSummary } from './geo.js';
import type { KeywordRanking, KeywordSource, PlannerExportRef, VolumeRange } from './keyword.js';
import type { ExclusionReason, OpportunityFormat, ScoreBreakdown } from './opportunity.js';
import type {
  FieldMetrics,
  CategoryScores,
  LabMetrics,
  PerformanceStrategy,
} from './performance.js';
import type { ProgramStage } from './program.js';

/**
 * The automatic quality bar before research approval (ACTION_PLAN §8.15.4, the defaults for a
 * mid-sized service business). A change to these numbers is a reviewed code change.
 */
export const DOSSIER_THRESHOLDS = {
  minEvidence: 30,
  minEvidenceSourceTypes: 4,
  minKeywords: 150,
  minCompetitors: 5,
  minOpportunities: 20,
  minGeoQuestions: 20,
  minGeoAssistants: 2,
} as const;

export const DOSSIER_CHECKS = [
  'scope_complete',
  'evidence_volume',
  'findings_supported',
  'personas_per_audience',
  'keyword_universe',
  'competitor_gaps',
  'opportunities_ranked',
  'opportunities_cited',
  'geo_baseline',
  'performance_baseline',
  'no_health_segmentation',
  'no_personal_data',
] as const;
export type DossierCheckId = (typeof DOSSIER_CHECKS)[number];

export interface DossierCheck {
  readonly id: DossierCheckId;
  readonly pass: boolean;
  /** Why, in one short English sentence (the Console shows its own Thai label per id). */
  readonly reason: string;
  /** The numbers behind it. */
  readonly detail: Readonly<Record<string, number | string | boolean | null>>;
}

/** The research scope the dossier was assembled for (ADR 0047). */
export interface DossierScope {
  readonly version: number;
  readonly goals: readonly string[];
  readonly audiences: readonly BriefAudience[];
  readonly currentSiteUrl: string | null;
  readonly constraints: readonly string[];
  readonly baseline: Baseline;
}

export interface DossierFinding {
  readonly id: string;
  readonly kind: string;
  readonly audience: Audience | null;
  readonly statement: string;
  readonly strength: 'supported' | 'weak';
  readonly evidence: number;
  readonly sourceTypes: number;
  readonly evidenceIds: readonly string[];
}

export interface DossierPersona {
  readonly id: string;
  readonly name: string;
  readonly audience: Audience;
  readonly description: string;
  readonly leadGoal: string;
  readonly cta: string;
  readonly status: PersonaStatus;
  readonly strength: 'supported' | 'weak';
  readonly freshUntil: string | null;
  readonly findingIds: readonly string[];
}

export interface DossierKeyword {
  readonly id: string;
  readonly query: string;
  readonly language: Language;
  readonly intent: Intent;
  readonly cluster: string;
  readonly source: KeywordSource;
  readonly volume: VolumeRange | null;
  readonly evidenceId: string | null;
  readonly mentionsHealth: boolean;
  readonly ranking: KeywordRanking | null;
  /** Set when the volume came from a person's approved Planner export (ADR 0045). */
  readonly plannerExport?: PlannerExportRef | null;
}

export interface DossierCompetitor {
  readonly id: string;
  readonly name: string;
  readonly siteUrl: string;
  readonly gaps: number;
}

export interface DossierOpportunity {
  readonly id: string;
  readonly title: string;
  readonly cluster: string;
  readonly intent: Intent;
  readonly audience: Audience;
  readonly format: OpportunityFormat | null;
  readonly angle: string | null;
  readonly status: 'active' | 'excluded';
  readonly exclusionReason: ExclusionReason | null;
  readonly alternativeAngle: string | null;
  readonly keywordIds: readonly string[];
  readonly personaIds: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly contentItemId: string | null;
  readonly scoring: ScoreBreakdown;
}

export interface DossierPerformance {
  readonly run: {
    readonly url: string;
    readonly strategy: PerformanceStrategy;
    readonly measuredOn: string;
    readonly scores: CategoryScores;
    readonly lab: LabMetrics;
    readonly field: FieldMetrics | null;
  } | null;
  readonly waiver: string | null;
}

/** Everything the dossier is assembled from, gathered by the application from each source. */
export interface DossierInputs {
  /** Null before the brand's research program exists (nothing recorded yet). */
  readonly programId: string | null;
  readonly brandId: string;
  readonly stage: ProgramStage;
  readonly generatedAt: string;
  readonly scope: DossierScope | null;
  readonly evidence: {
    readonly total: number;
    readonly bySourceType: readonly { readonly sourceType: string; readonly count: number }[];
  };
  /** Excerpts of the newest evidence, for the personal-data check (not kept in the dossier). */
  readonly evidenceExcerpts: readonly string[];
  readonly findings: readonly DossierFinding[];
  readonly personas: readonly DossierPersona[];
  readonly keywords: readonly DossierKeyword[];
  readonly competitors: readonly DossierCompetitor[];
  readonly gaps: readonly GapRow[];
  /** Notes on gap rows, for the personal-data check (not kept in the dossier). */
  readonly gapNotes: readonly string[];
  readonly opportunities: readonly DossierOpportunity[];
  readonly geo: {
    readonly summary: GeoSummary;
    readonly baseline: { readonly capturedOn: string; readonly summary: GeoSummary } | null;
    readonly comparison: GeoComparison | null;
  };
  readonly performance: DossierPerformance;
  /**
   * True when the brand has the health_wellness claim pack (ADR 0049): only then does
   * `no_health_segmentation` look for health terms. Not kept in the dossier.
   */
  readonly healthGuard: boolean;
}

export type ResearchDossier = Omit<
  DossierInputs,
  'evidenceExcerpts' | 'gapNotes' | 'healthGuard'
> & {
  readonly checks: readonly DossierCheck[];
  /** True when every check passes: only then can research be submitted for approval. */
  readonly passed: boolean;
};

/** Personas that speak for the brand in the dossier: not rejected or retired. */
const IN_USE: readonly PersonaStatus[] = ['draft', 'pending_confirmation', 'confirmed', 'stale'];

function check(
  id: DossierCheckId,
  pass: boolean,
  reason: string,
  detail: DossierCheck['detail'] = {},
): DossierCheck {
  return { id, pass, reason, detail };
}

function scopeCheck(inputs: DossierInputs): DossierCheck {
  const scope = inputs.scope;
  return scope === null
    ? check('scope_complete', false, 'No research scope has been saved')
    : check('scope_complete', true, 'The scope has goals, audiences and a baseline', {
        version: scope.version,
        goals: scope.goals.length,
        audiences: scope.audiences.length,
      });
}

function evidenceCheck(inputs: DossierInputs): DossierCheck {
  const { total, bySourceType } = inputs.evidence;
  const types = bySourceType.filter((row) => row.count > 0).length;
  const pass =
    total >= DOSSIER_THRESHOLDS.minEvidence && types >= DOSSIER_THRESHOLDS.minEvidenceSourceTypes;
  return check(
    'evidence_volume',
    pass,
    pass
      ? 'Enough evidence from enough kinds of source'
      : `Needs at least ${String(DOSSIER_THRESHOLDS.minEvidence)} evidence rows from ${String(DOSSIER_THRESHOLDS.minEvidenceSourceTypes)} source types`,
    { evidence: total, sourceTypes: types },
  );
}

function findingsCheck(inputs: DossierInputs, personas: readonly DossierPersona[]): DossierCheck {
  const used = new Set(personas.flatMap((persona) => persona.findingIds));
  const findings = inputs.findings.filter((finding) => used.has(finding.id));
  const weak = findings.filter((finding) => finding.strength === 'weak').length;
  const pass = findings.length > 0 && weak === 0;
  return check(
    'findings_supported',
    pass,
    findings.length === 0
      ? 'No finding is used by a persona yet'
      : weak === 0
        ? 'Every finding the personas use is supported'
        : 'Some findings the personas use are weak (hypotheses): add evidence',
    { used: findings.length, weak },
  );
}

/** The audiences of the scope with no confirmed persona (stale ones do not count). */
export function uncoveredAudiences(
  audiences: readonly BriefAudience[],
  personas: readonly { readonly audience: Audience; readonly status: PersonaStatus }[],
): Audience[] {
  return audiences
    .map((audience) => audience.audience)
    .filter(
      (audience) =>
        !personas.some(
          (persona) => persona.audience === audience && persona.status === 'confirmed',
        ),
    );
}

function personasCheck(inputs: DossierInputs): DossierCheck {
  if (inputs.scope === null) {
    return check('personas_per_audience', false, 'The research scope names no audience yet');
  }
  const missing = uncoveredAudiences(inputs.scope.audiences, inputs.personas);
  return check(
    'personas_per_audience',
    missing.length === 0,
    missing.length === 0
      ? 'Every targeted audience has a confirmed persona'
      : `No confirmed persona for: ${missing.join(', ')}`,
    { audiences: inputs.scope.audiences.length, missing: missing.join(',') },
  );
}

function keywordCheck(inputs: DossierInputs): DossierCheck {
  const total = inputs.keywords.length;
  const pass = total >= DOSSIER_THRESHOLDS.minKeywords;
  return check(
    'keyword_universe',
    pass,
    pass
      ? 'The keyword universe is large enough, each query with intent and cluster'
      : `Needs at least ${String(DOSSIER_THRESHOLDS.minKeywords)} keywords with intent`,
    {
      keywords: total,
      clusters: new Set(inputs.keywords.map((keyword) => keyword.cluster)).size,
      withoutVolume: inputs.keywords.filter((keyword) => keyword.volume === null).length,
    },
  );
}

function competitorCheck(inputs: DossierInputs): DossierCheck {
  const withGaps = inputs.competitors.filter((competitor) => competitor.gaps > 0).length;
  const pass = withGaps >= DOSSIER_THRESHOLDS.minCompetitors;
  return check(
    'competitor_gaps',
    pass,
    pass
      ? 'Enough competitors in the gap table'
      : `Needs at least ${String(DOSSIER_THRESHOLDS.minCompetitors)} competitors with recorded topics`,
    { competitors: withGaps, gaps: inputs.gaps.filter((row) => row.isGap).length },
  );
}

function opportunityChecks(inputs: DossierInputs): DossierCheck[] {
  const active = inputs.opportunities.filter((row) => row.status === 'active');
  const ranked = active.filter((row) => row.scoring.score > 0).length;
  const uncited = inputs.opportunities.filter(
    (row) => row.evidenceIds.length === 0 || row.keywordIds.length === 0,
  ).length;
  return [
    check(
      'opportunities_ranked',
      ranked >= DOSSIER_THRESHOLDS.minOpportunities,
      ranked >= DOSSIER_THRESHOLDS.minOpportunities
        ? 'Enough opportunities with a score above zero'
        : `Needs at least ${String(DOSSIER_THRESHOLDS.minOpportunities)} active opportunities scoring above zero`,
      {
        ranked,
        active: active.length,
        excluded: inputs.opportunities.length - active.length,
      },
    ),
    check(
      'opportunities_cited',
      inputs.opportunities.length > 0 && uncited === 0,
      inputs.opportunities.length === 0
        ? 'No opportunity recorded yet'
        : uncited === 0
          ? 'Every opportunity cites evidence and keywords'
          : 'Some opportunities cite no evidence or keywords',
      { opportunities: inputs.opportunities.length, uncited },
    ),
  ];
}

function geoCheck(inputs: DossierInputs): DossierCheck {
  const { summary, baseline } = inputs.geo;
  const pass =
    summary.answeredQuestions >= DOSSIER_THRESHOLDS.minGeoQuestions &&
    summary.assistantsCovered >= DOSSIER_THRESHOLDS.minGeoAssistants &&
    baseline !== null;
  return check(
    'geo_baseline',
    pass,
    pass
      ? 'The GEO baseline is captured over enough questions and assistants'
      : `Needs at least ${String(DOSSIER_THRESHOLDS.minGeoQuestions)} answered questions across ${String(DOSSIER_THRESHOLDS.minGeoAssistants)} assistants, and a captured baseline`,
    {
      answeredQuestions: summary.answeredQuestions,
      assistants: summary.assistantsCovered,
      baselineCaptured: baseline !== null,
    },
  );
}

function performanceCheck(inputs: DossierInputs): DossierCheck {
  const { run, waiver } = inputs.performance;
  if (run !== null) {
    return check('performance_baseline', true, 'The current site is measured', {
      measuredOn: run.measuredOn,
      performance: run.scores.performance,
    });
  }
  if (waiver !== null) {
    return check('performance_baseline', true, 'Waived by a person, with a reason', {
      waived: true,
    });
  }
  if (inputs.scope !== null && inputs.scope.currentSiteUrl === null) {
    return check('performance_baseline', true, 'The brand has no current site to measure', {
      currentSite: false,
    });
  }
  return check(
    'performance_baseline',
    false,
    'Measure the current site, or waive the baseline with a reason',
  );
}

function healthCheck(inputs: DossierInputs, personas: readonly DossierPersona[]): DossierCheck {
  if (!inputs.healthGuard) {
    return check(
      'no_health_segmentation',
      true,
      'Not applicable: the brand has no health_wellness claim pack',
      { places: 0 },
    );
  }
  const used = new Set(personas.flatMap((persona) => persona.findingIds));
  const fields: Record<string, string> = {};
  for (const persona of personas) {
    fields[`persona:${persona.id}`] = `${persona.name}\n${persona.description}\n${persona.cta}`;
  }
  for (const finding of inputs.findings) {
    if (used.has(finding.id)) fields[`finding:${finding.id}`] = finding.statement;
  }
  for (const audience of inputs.scope?.audiences ?? []) {
    fields[`scope:${audience.audience}`] = audience.description;
  }
  for (const opportunity of inputs.opportunities) {
    if (opportunity.status === 'active') {
      fields[`opportunity:${opportunity.id}`] = `${opportunity.title}\n${opportunity.angle ?? ''}`;
    }
  }
  const match = findHealthTerms(fields);
  return check(
    'no_health_segmentation',
    match.terms.length === 0,
    match.terms.length === 0
      ? 'Nothing segments or targets by a health condition'
      : `Health condition terms found: ${match.terms.join(', ')}`,
    { places: match.fields.length },
  );
}

function privacyCheck(inputs: DossierInputs): DossierCheck {
  const flagged = [...inputs.evidenceExcerpts, ...inputs.gapNotes].filter(
    (text) => residualPersonalMarker(text) !== undefined,
  ).length;
  return check(
    'no_personal_data',
    flagged === 0,
    flagged === 0
      ? 'No evidence or note points at a person'
      : 'Some evidence or notes still point at a person',
    { checked: inputs.evidenceExcerpts.length + inputs.gapNotes.length, flagged },
  );
}

/** Runs every quality check of §8.15.4 over the inputs, in catalogue order. */
export function dossierChecks(inputs: DossierInputs): DossierCheck[] {
  const personas = inputs.personas.filter((persona) => IN_USE.includes(persona.status));
  return [
    scopeCheck(inputs),
    evidenceCheck(inputs),
    findingsCheck(inputs, personas),
    personasCheck(inputs),
    keywordCheck(inputs),
    competitorCheck(inputs),
    ...opportunityChecks(inputs),
    geoCheck(inputs),
    performanceCheck(inputs),
    healthCheck(inputs, personas),
    privacyCheck(inputs),
  ];
}

/**
 * The Research Dossier (§8.15.4): every artefact in one deterministic document with its checks.
 * The same inputs always give the same dossier, so its hash identifies what was approved.
 */
export function assembleDossier(inputs: DossierInputs): ResearchDossier {
  const checks = dossierChecks(inputs);
  return {
    programId: inputs.programId,
    brandId: inputs.brandId,
    stage: inputs.stage,
    generatedAt: inputs.generatedAt,
    scope: inputs.scope,
    evidence: inputs.evidence,
    findings: inputs.findings,
    personas: inputs.personas,
    keywords: inputs.keywords,
    competitors: inputs.competitors,
    gaps: inputs.gaps,
    opportunities: inputs.opportunities,
    geo: inputs.geo,
    performance: inputs.performance,
    checks,
    passed: checks.every((row) => row.pass),
  };
}
