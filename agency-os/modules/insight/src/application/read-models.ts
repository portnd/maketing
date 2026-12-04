import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import { addDays, bangkokDate, bangkokMidnight, firstNonZero } from '../domain/common.js';
import {
  MAX_OWNED_DAYS,
  MIN_OWNED_DAYS,
  mergeSmallGroups,
  repeatRate,
  summariseQueries,
  TOP_ROWS,
  type CountRow,
  type QuerySummary,
  type RepeatRate,
} from '../domain/owned-audience.js';
import {
  ATTRIBUTION_DAYS,
  leadsByPersona,
  MAX_LEAD_DAYS,
  MIN_LEAD_DAYS,
} from '../domain/persona-leads.js';
import type { PersonaStatus } from '../domain/persona.js';
import type {
  BrandFacts,
  BrandRef,
  CampaignRow,
  DimensionRow,
  IcpFacts,
  InsightUnitOfWork,
  OwnedAudienceSource,
  PersonaLeadSource,
} from './ports.js';

/** Search Console queries one read summarises at most (the long tail adds nothing to themes). */
export const MAX_QUERY_ROWS = 2_000;
/** Content items and warehouse rows one leads read takes at most. */
export const MAX_PERSONA_ITEMS = 3_000;
export const MAX_CAMPAIGN_DAYS = 100_000;
/** Personas listed per leads read (every persona of a brand, realistically a handful). */
export const MAX_LEAD_PERSONAS = 200;

export interface OwnedAudience {
  readonly from: string;
  readonly to: string;
  readonly searchConsole: QuerySummary;
  readonly ga4: {
    readonly channels: readonly DimensionRow[];
    readonly devices: readonly DimensionRow[];
    readonly landingPages: readonly DimensionRow[];
  };
  readonly metaAds: { readonly campaigns: readonly CampaignRow[] };
  readonly booking:
    | { readonly available: false }
    | {
        readonly available: true;
        readonly total: number;
        readonly services: readonly CountRow[];
        readonly areas: readonly CountRow[];
        readonly repeat: RepeatRate;
      };
  readonly b2bIcp: IcpFacts | null;
}

export interface PersonaLeadRow {
  readonly personaId: string;
  readonly name: string;
  readonly status: PersonaStatus;
  readonly items: number;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly metaLeads: number;
  readonly leads: number;
}

export interface PersonaLeads {
  readonly from: string;
  readonly to: string;
  readonly attributionDays: number;
  readonly personas: readonly PersonaLeadRow[];
}

export interface ReadModelDependencies {
  readonly uow: InsightUnitOfWork;
  readonly brands: BrandFacts;
  readonly owned: OwnedAudienceSource;
  readonly leads: PersonaLeadSource;
  readonly containsPersonalData: (text: string) => boolean;
  readonly clock: Clock;
}

export interface InsightReadModels {
  /** Aggregates of the brand's own data over the last `days` days, for the chat to cite. */
  ownedAudience(ref: BrandRef, days: number): Promise<Result<OwnedAudience, AppError>>;
  /** Attributed leads of items published for each persona in the last `days` days. */
  personaLeads(ref: BrandRef, days: number): Promise<Result<PersonaLeads, AppError>>;
}

function daysError(days: number, min: number, max: number): AppError | undefined {
  return Number.isInteger(days) && days >= min && days <= max
    ? undefined
    : new AppError('VALIDATION_FAILED', `Invalid span: ${String(min)}–${String(max)} days`, {
        details: { field: 'days' },
      });
}

/** The read models of ADR 0035 §2 and §6, deterministic over what other modules expose. */
export function createInsightReadModels(deps: ReadModelDependencies): InsightReadModels {
  /** Up to yesterday: today's numbers are still arriving. */
  const rangeOf = (days: number) => {
    const to = addDays(bangkokDate(deps.clock.now()), -1);
    return { from: addDays(to, 1 - days), to };
  };

  return {
    async ownedAudience(ref, days) {
      const problem = daysError(days, MIN_OWNED_DAYS, MAX_OWNED_DAYS);
      if (problem !== undefined) return err(problem);
      if (!(await deps.brands.brandExists(ref))) {
        return err(new AppError('NOT_FOUND', 'Brand not found'));
      }
      const range = rangeOf(days);
      const [queries, ga4, campaigns, bookings, icp, serviceAreas] = await Promise.all([
        deps.owned.searchQueries(ref, range, MAX_QUERY_ROWS),
        deps.owned.ga4Breakdown(ref, range, TOP_ROWS),
        deps.owned.metaCampaigns(ref, range, TOP_ROWS),
        deps.owned.bookings(ref, range),
        deps.owned.icp(ref),
        deps.brands.serviceAreas(ref),
      ]);
      return ok({
        ...range,
        searchConsole: summariseQueries(queries, deps.containsPersonalData, serviceAreas),
        ga4,
        metaAds: { campaigns },
        booking:
          bookings === null
            ? { available: false }
            : {
                available: true,
                total: bookings.total,
                services: mergeSmallGroups(bookings.services, 'other'),
                areas: mergeSmallGroups(bookings.areas, 'other'),
                repeat: repeatRate(bookings.customerIds),
              },
        b2bIcp: icp,
      });
    },

    async personaLeads(ref, days) {
      const problem = daysError(days, MIN_LEAD_DAYS, MAX_LEAD_DAYS);
      if (problem !== undefined) return err(problem);
      if (!(await deps.brands.brandExists(ref))) {
        return err(new AppError('NOT_FOUND', 'Brand not found'));
      }
      const today = bangkokDate(deps.clock.now());
      const from = addDays(today, 1 - days);
      // Results of the last item count up to 30 days after it was published.
      const window = { start: bangkokMidnight(from), end: bangkokMidnight(addDays(today, 1)) };
      const range = { from, to: today };
      const [items, ga4, meta, personas] = await Promise.all([
        deps.leads.personaItems(ref, window, MAX_PERSONA_ITEMS),
        deps.leads.contentCampaignDays(ref, range, MAX_CAMPAIGN_DAYS),
        deps.leads.metaCampaignDays(ref, range, MAX_CAMPAIGN_DAYS),
        deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.personas.list(ref.brandId, { limit: MAX_LEAD_PERSONAS }),
        ),
      ]);
      const totals = new Map(
        leadsByPersona(items, ga4, meta, today).map((row) => [row.personaId, row]),
      );
      const rows = personas.map((persona) => {
        const sum = totals.get(persona.id);
        return {
          personaId: persona.id,
          name: persona.name,
          status: persona.status,
          items: sum?.items ?? 0,
          sessions: sum?.sessions ?? 0,
          keyEvents: sum?.keyEvents ?? 0,
          metaLeads: sum?.metaLeads ?? 0,
          leads: sum?.leads ?? 0,
        };
      });
      rows.sort((a, b) =>
        firstNonZero(b.leads - a.leads, b.items - a.items, a.name.localeCompare(b.name)),
      );
      return ok({ from, to: today, attributionDays: ATTRIBUTION_DAYS, personas: rows });
    },
  };
}
