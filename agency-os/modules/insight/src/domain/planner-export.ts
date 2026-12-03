import { redactPersonalData } from '@agency-os/brand-brain/contract';
import {
  err,
  ok,
  type AppError,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  addDays,
  charLength,
  cleanLine,
  conflict,
  daysBetween,
  invalid,
  parseDate,
  type Actor,
  type BrandId,
  type EvidenceId,
} from './common.js';
import { MAX_EVIDENCE_AGE_DAYS, residualPersonalMarker, type EvidenceInput } from './evidence.js';

export type PlannerExportId = Id<'PlannerExportId'>;

/**
 * A person's own Google Ads Keyword Planner export (ADR 0045): submitted (by the chat or a
 * person), then approved or rejected by a person in the Console. Only an approved export becomes
 * evidence and demand.
 */
export const PLANNER_EXPORT_STATUSES = ['pending_approval', 'approved', 'rejected'] as const;
export type PlannerExportStatus = (typeof PLANNER_EXPORT_STATUSES)[number];

/** Decided only by this module (the generic approvals queue links to the Console page). */
export const PLANNER_EXPORT_APPROVAL_KIND = 'insight.planner_export';

/** Rows one export holds at most: the size of a keyword universe. */
export const MAX_PLANNER_ROWS = 2_000;
/** Exports waiting for a person at once, per brand. */
export const MAX_PENDING_PLANNER_EXPORTS = 5;
export const MAX_PLANNER_LABEL_CHARS = 120;
export const MAX_PLANNER_TARGETING_CHARS = 120;
export const MAX_PLANNER_QUERY_CHARS = 150;
export const MAX_PLANNER_SHOWN_CHARS = 40;
/** Planner averages over at most four years. */
export const MAX_PLANNER_PERIOD_DAYS = 4 * 366;
export const MAX_PLANNER_VOLUME = 10_000_000_000;

/** One row as the chat or a person sends it: the query and the text Planner showed. */
export interface PlannerRowInput {
  readonly query: string;
  readonly shown: string;
}

/** An export as submitted: untrusted. */
export interface PlannerExportInput {
  readonly label: string;
  readonly exportedOn: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly locations: string;
  readonly language: string;
  readonly rows: readonly PlannerRowInput[];
}

export interface PlannerRow {
  /** Cleaned and lower-cased: the keyword universe's key. */
  readonly query: string;
  /** Exactly what Planner showed (cleaned to one line). */
  readonly shown: string;
  readonly min: number;
  readonly max: number;
}

export interface PlannerExport {
  readonly id: PlannerExportId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly label: string;
  readonly exportedOn: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly locations: string;
  readonly language: string;
  readonly rowCount: number;
  readonly status: PlannerExportStatus;
  readonly openApprovalId: string | null;
  /** The evidence its approval recorded; null until approved. */
  readonly evidenceId: EvidenceId | null;
  readonly requestedBy: Actor;
  readonly decidedBy: UserId | null;
  readonly decidedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PlannerExportWithRows extends PlannerExport {
  readonly rows: readonly PlannerRow[];
}

/** The newest approved Planner row of a query, as other modules read it. */
export interface PlannerVolume {
  readonly query: string;
  readonly shown: string;
  readonly min: number;
  readonly max: number;
  readonly exportId: PlannerExportId;
  readonly evidenceId: EvidenceId;
  readonly label: string;
  readonly exportedOn: string;
  readonly periodFrom: string;
  readonly periodTo: string;
}

const entity = 'Keyword Planner export';

/** The comparison key of a query: cleaned and lower-cased (the web module's `phraseKey`). */
export const queryKey = (value: string): string => cleanLine(value).toLowerCase();

const UNITS: Readonly<Record<string, number>> = {
  k: 1_000,
  m: 1_000_000,
  พัน: 1_000,
  หมื่น: 10_000,
  แสน: 100_000,
  ล้าน: 1_000_000,
};
const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|พัน|หมื่น|แสน|ล้าน)?`;
const EXACT = new RegExp(`^${AMOUNT}$`, 'iu');
const RANGE = new RegExp(String.raw`^${AMOUNT}\s*(?:-|–|—|to|ถึง)\s*${AMOUNT}$`, 'iu');

/** A whole number from digits and an optional unit, or undefined (1.3K → 1300; 1.5 → none). */
function amount(digits: string | undefined, unit: string | undefined): number | undefined {
  /* v8 ignore next -- the patterns always capture the digits */
  if (digits === undefined) return undefined;
  const [whole = '', fraction = ''] = digits.replaceAll(',', '').split('.');
  const scale = unit === undefined ? 1 : UNITS[unit.toLowerCase()];
  /* v8 ignore next -- the patterns only capture listed units */
  if (scale === undefined) return undefined;
  const product = Number(whole + fraction) * scale;
  const divisor = 10 ** fraction.length;
  if (!Number.isSafeInteger(product) || product % divisor !== 0) return undefined;
  return product / divisor;
}

/**
 * The range Planner's shown text stands for, or undefined. An exact count (`1300`, `1,300`,
 * `1.3K`) is a range of one value; a range is two amounts with an en dash, em dash, hyphen, `to`
 * or `ถึง` between them (`10 – 100`, `1K-10K`, `1 พัน – 1 หมื่น`). Never a guess.
 */
export function parseShownVolume(
  shown: string,
): { readonly min: number; readonly max: number } | undefined {
  const text = cleanLine(shown);
  const exact = EXACT.exec(text);
  let min: number | undefined;
  let max: number | undefined;
  if (exact === null) {
    const range = RANGE.exec(text);
    if (range === null) return undefined;
    min = amount(range[1], range[2]);
    max = amount(range[3], range[4]);
  } else {
    min = amount(exact[1], exact[2]);
    max = min;
  }
  if (min === undefined || max === undefined || min > max || max > MAX_PLANNER_VOLUME) {
    return undefined;
  }
  return { min, max };
}

function personal(field: string, marker: string): AppError {
  return conflict('A Keyword Planner export must not hold personal data', {
    reason: 'personal_data_in_evidence',
    field,
    marker,
  });
}

/** Why a line still looks personal, or undefined (redaction or a handle or profile link). */
function personalMarker(line: string): string | undefined {
  const redaction = redactPersonalData(line);
  const removed = Object.values(redaction.counts).some((count) => count > 0);
  return removed ? 'identifier' : residualPersonalMarker(line);
}

function line(value: string, field: string, max: number): Result<string, AppError> {
  const text = cleanLine(value);
  if (text === '' || charLength(text) > max) {
    return err(invalid(entity, field, `1–${String(max)} characters`));
  }
  const marker = personalMarker(text);
  return marker === undefined ? ok(text) : err(personal(field, marker));
}

function rowsOf(rows: readonly PlannerRowInput[]): Result<PlannerRow[], AppError> {
  if (rows.length === 0 || rows.length > MAX_PLANNER_ROWS) {
    return err(invalid(entity, 'rows', `1–${String(MAX_PLANNER_ROWS)} rows`));
  }
  const seen = new Set<string>();
  const out: PlannerRow[] = [];
  for (const [index, input] of rows.entries()) {
    const field = `rows.${String(index)}`;
    const query = line(input.query, `${field}.query`, MAX_PLANNER_QUERY_CHARS);
    if (!query.ok) return query;
    const key = queryKey(query.value);
    if (seen.has(key)) {
      return err(
        conflict('A query appears once per export', {
          reason: 'duplicate_query',
          field,
          query: key,
        }),
      );
    }
    seen.add(key);
    const shown = cleanLine(input.shown);
    if (shown === '' || charLength(shown) > MAX_PLANNER_SHOWN_CHARS) {
      return err(
        invalid(entity, `${field}.shown`, `1–${String(MAX_PLANNER_SHOWN_CHARS)} characters`),
      );
    }
    const range = parseShownVolume(shown);
    if (range === undefined) {
      return err(
        invalid(
          entity,
          `${field}.shown`,
          'what Planner showed: a count (1300, 1.3K) or a range (10 – 100, 1K – 10K)',
        ),
      );
    }
    out.push({ query: key, shown, min: range.min, max: range.max });
  }
  return ok(out);
}

/**
 * Checks a submitted export: a label, the export day (in the last 365 days, not in the future), the
 * period Planner averaged over (ending on or before the export day, at most four years), the
 * targeting as Planner showed it, and 1–2,000 rows, each a query once with the text Planner
 * showed, parsed here. Always `pending_approval`: only a person's approval makes it evidence.
 */
export function preparePlannerExport(
  input: PlannerExportInput,
  context: {
    readonly id: PlannerExportId;
    readonly tenantId: TenantId;
    readonly brandId: BrandId;
    readonly approvalId: string;
    readonly requestedBy: Actor;
    readonly today: string;
    readonly now: Date;
  },
): Result<PlannerExportWithRows, AppError> {
  const label = line(input.label, 'label', MAX_PLANNER_LABEL_CHARS);
  if (!label.ok) return label;
  const locations = line(input.locations, 'locations', MAX_PLANNER_TARGETING_CHARS);
  if (!locations.ok) return locations;
  const language = line(input.language, 'language', MAX_PLANNER_TARGETING_CHARS);
  if (!language.ok) return language;
  const exportedOn = parseDate(input.exportedOn);
  if (exportedOn === undefined) return err(invalid(entity, 'exportedOn', 'a date YYYY-MM-DD'));
  if (exportedOn > context.today) return err(invalid(entity, 'exportedOn', 'in the future'));
  if (exportedOn < addDays(context.today, -MAX_EVIDENCE_AGE_DAYS)) {
    return err(invalid(entity, 'exportedOn', `older than ${String(MAX_EVIDENCE_AGE_DAYS)} days`));
  }
  const periodFrom = parseDate(input.periodFrom);
  const periodTo = parseDate(input.periodTo);
  if (periodFrom === undefined) return err(invalid(entity, 'periodFrom', 'a date YYYY-MM-DD'));
  if (periodTo === undefined) return err(invalid(entity, 'periodTo', 'a date YYYY-MM-DD'));
  if (periodFrom > periodTo || periodTo > exportedOn) {
    return err(invalid(entity, 'periodTo', 'periodFrom ≤ periodTo ≤ exportedOn'));
  }
  if (daysBetween(periodFrom, periodTo) > MAX_PLANNER_PERIOD_DAYS) {
    return err(invalid(entity, 'periodFrom', 'a period of at most four years'));
  }
  const rows = rowsOf(input.rows);
  if (!rows.ok) return rows;
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    label: label.value,
    exportedOn,
    periodFrom,
    periodTo,
    locations: locations.value,
    language: language.value,
    rowCount: rows.value.length,
    status: 'pending_approval',
    openApprovalId: context.approvalId,
    evidenceId: null,
    requestedBy: context.requestedBy,
    decidedBy: null,
    decidedAt: null,
    createdAt: context.now,
    updatedAt: context.now,
    rows: rows.value,
  });
}

/**
 * A person's decision on a pending export. Approval links the evidence it recorded; rejection
 * keeps the rows for the record and links nothing.
 */
export function decidePlannerExport(
  plannerExport: PlannerExport,
  decision: 'approve' | 'reject',
  by: UserId,
  evidenceId: EvidenceId | null,
  now: Date,
): Result<PlannerExport, AppError> {
  if (plannerExport.status !== 'pending_approval') {
    return err(
      conflict('This Keyword Planner export is not waiting for a decision', {
        reason: 'invalid_transition',
        from: plannerExport.status,
        to: decision === 'approve' ? 'approved' : 'rejected',
      }),
    );
  }
  if ((decision === 'approve') !== (evidenceId !== null)) {
    throw new Error('An approved export links its evidence, and only then');
  }
  return ok({
    ...plannerExport,
    status: decision === 'approve' ? 'approved' : 'rejected',
    openApprovalId: null,
    evidenceId,
    decidedBy: by,
    decidedAt: now,
    updatedAt: now,
  });
}

/** The one evidence row an approved export records (ADR 0045 §1). */
export function plannerEvidenceInput(plannerExport: PlannerExport): EvidenceInput {
  const { label, periodFrom, periodTo, locations, language, rowCount } = plannerExport;
  return {
    sourceType: 'keyword_planner',
    method: 'manual',
    dataset: `Keyword Planner export "${label}", ${periodFrom}–${periodTo}`,
    excerpt:
      `Average monthly searches for ${String(rowCount)} keywords from a person's own Google Ads ` +
      `Keyword Planner export (${locations}; ${language}; ${periodFrom} to ${periodTo}), stored ` +
      'exactly as Planner showed them and approved in the Console.',
    metric: { label: 'keywords', value: rowCount },
    observedOn: plannerExport.exportedOn,
  };
}
