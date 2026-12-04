import type { AudienceDataStore, GrowthDataStore, LocalDate } from '@agency-os/analytics';
import {
  MAX_BOOKINGS_PAGE,
  MAX_LIST_DAYS,
  type BookingService,
  type BrandId as BookingBrandId,
  type CatalogueService,
} from '@agency-os/booking';
import type { ContentInsights, PersonaCheck } from '@agency-os/content';
import type {
  Evidence,
  FindingView,
  InsightReadModels,
  InsightService,
  OwnedAudience,
  OwnedAudienceSource,
  PersonaLeadSource,
  PersonaLeads,
  PersonaView,
  PlannerExport,
  PlannerExportWithRows,
  Strength,
} from '@agency-os/insight';
import { map, type AppError, type Result } from '@agency-os/kernel';
import type { PipelineService } from '@agency-os/pipeline';
import type {
  EvidenceDto,
  FindingDto,
  InsightPort,
  OwnedAudienceDto,
  PersonaDto,
  PersonaLeadsDto,
  PlannerExportDetailDto,
  PlannerExportDto,
  StrengthDto,
  TenantAccessScope,
} from '../ports.js';

/** Adds `key: value` only when the value is present (the DTOs leave absent values out). */
const present = <K extends string, V>(key: K, value: V | null): Partial<Record<K, V>> =>
  value === null ? {} : ({ [key]: value } as Record<K, V>);

export function toEvidenceDto(evidence: Evidence): EvidenceDto {
  return {
    id: evidence.id,
    brandId: evidence.brandId,
    sourceType: evidence.sourceType,
    method: evidence.method,
    ...present('sourceUrl', evidence.sourceUrl),
    ...present('dataset', evidence.dataset),
    excerpt: evidence.excerpt,
    redactedItems: evidence.redactedItems,
    ...(evidence.metric !== null && { metric: { ...evidence.metric } }),
    observedOn: evidence.observedOn,
    recordedBy: evidence.recordedBy,
    createdAt: evidence.createdAt.toISOString(),
  };
}

export function toPlannerExportDto(plannerExport: PlannerExport): PlannerExportDto {
  return {
    id: plannerExport.id,
    brandId: plannerExport.brandId,
    label: plannerExport.label,
    exportedOn: plannerExport.exportedOn,
    periodFrom: plannerExport.periodFrom,
    periodTo: plannerExport.periodTo,
    locations: plannerExport.locations,
    language: plannerExport.language,
    rowCount: plannerExport.rowCount,
    status: plannerExport.status,
    ...present('openApprovalId', plannerExport.openApprovalId),
    ...present('evidenceId', plannerExport.evidenceId),
    requestedBy: plannerExport.requestedBy,
    ...present('decidedBy', plannerExport.decidedBy),
    ...present('decidedAt', plannerExport.decidedAt?.toISOString() ?? null),
    createdAt: plannerExport.createdAt.toISOString(),
    updatedAt: plannerExport.updatedAt.toISOString(),
  };
}

export const toPlannerExportDetailDto = (
  plannerExport: PlannerExportWithRows,
): PlannerExportDetailDto => ({
  ...toPlannerExportDto(plannerExport),
  rows: plannerExport.rows.map((row) => ({ ...row })),
});

const toStrengthDto = (strength: Strength): StrengthDto => ({
  evidence: strength.evidence,
  sourceTypes: strength.sourceTypes,
  ...present('newestObservedOn', strength.newestObservedOn),
  label: strength.label,
});

export function toFindingDto(finding: FindingView): FindingDto {
  return {
    id: finding.id,
    brandId: finding.brandId,
    kind: finding.kind,
    ...present('audience', finding.audience),
    statement: finding.statement,
    evidenceIds: [...finding.evidenceIds],
    strength: toStrengthDto(finding.strength),
    createdBy: finding.createdBy,
    createdAt: finding.createdAt.toISOString(),
  };
}

export function toPersonaDto(persona: PersonaView): PersonaDto {
  return {
    id: persona.id,
    brandId: persona.brandId,
    name: persona.name,
    audience: persona.audience,
    description: persona.description,
    leadGoal: persona.leadGoal,
    cta: persona.cta,
    findingIds: [...persona.findingIds],
    status: persona.status,
    ...present('openApprovalId', persona.openApprovalId),
    ...present('lastConfirmedAt', persona.lastConfirmedAt?.toISOString() ?? null),
    ...present('decidedBy', persona.decidedBy),
    ...present('decidedAt', persona.decidedAt?.toISOString() ?? null),
    ...present('staleSince', persona.staleSince?.toISOString() ?? null),
    ...present('retiredAt', persona.retiredAt?.toISOString() ?? null),
    strength: toStrengthDto(persona.strength),
    ...present('freshUntil', persona.freshUntil),
    findings: persona.findings.map(toFindingDto),
    createdBy: persona.createdBy,
    createdAt: persona.createdAt.toISOString(),
    updatedAt: persona.updatedAt.toISOString(),
  };
}

export function toOwnedAudienceDto(audience: OwnedAudience): OwnedAudienceDto {
  const booking = audience.booking;
  return {
    from: audience.from,
    to: audience.to,
    searchConsole: {
      totalQueries: audience.searchConsole.totalQueries,
      droppedForPersonalData: audience.searchConsole.droppedForPersonalData,
      topQueries: audience.searchConsole.topQueries.map((row) => ({ ...row })),
      intents: audience.searchConsole.intents.map((row) => ({
        ...row,
        theme: row.theme as OwnedAudienceDto['searchConsole']['intents'][number]['theme'],
      })),
      tokens: audience.searchConsole.tokens.map((row) => ({ ...row })),
    },
    ga4: {
      channels: audience.ga4.channels.map((row) => ({ ...row })),
      devices: audience.ga4.devices.map((row) => ({ ...row })),
      landingPages: audience.ga4.landingPages.map((row) => ({ ...row })),
    },
    metaAds: { campaigns: audience.metaAds.campaigns.map((row) => ({ ...row })) },
    booking: booking.available
      ? {
          available: true,
          total: booking.total,
          services: booking.services.map((row) => ({ ...row })),
          areas: booking.areas.map((row) => ({ ...row })),
          repeat: {
            identifiedCustomers: booking.repeat.identifiedCustomers,
            repeatCustomers: booking.repeat.repeatCustomers,
            ...present('rate', booking.repeat.rate),
          },
        }
      : { available: false },
    ...(audience.b2bIcp !== null && {
      b2bIcp: {
        industries: [...audience.b2bIcp.industries],
        sizeBands: [...audience.b2bIcp.sizeBands],
        regions: [...audience.b2bIcp.regions],
        roles: [...audience.b2bIcp.roles],
        ...present('notes', audience.b2bIcp.notes),
      },
    }),
  };
}

export const toPersonaLeadsDto = (leads: PersonaLeads): PersonaLeadsDto => ({
  from: leads.from,
  to: leads.to,
  attributionDays: leads.attributionDays,
  personas: leads.personas.map((row) => ({ ...row })),
});

/** Insight (ADR 0035) as the HTTP layer sees it: the actor is the calling user. */
export function createInsightAdapter(
  service: InsightService,
  readModels: InsightReadModels,
): InsightPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BookingBrandId,
  });
  const user = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });
  const persona = (result: Result<PersonaView, AppError>) => map(result, toPersonaDto);
  return {
    async listEvidence(scope, brandId, query) {
      return map(await service.listEvidence(brand(scope, brandId), query), (rows) =>
        rows.map(toEvidenceDto),
      );
    },
    async recordEvidence(scope, brandId, input) {
      return map(
        await service.recordEvidence(brand(scope, brandId), input, user(scope)),
        toEvidenceDto,
      );
    },
    async listFindings(scope, brandId, query) {
      return map(await service.listFindings(brand(scope, brandId), query), (rows) =>
        rows.map(toFindingDto),
      );
    },
    async proposeFinding(scope, brandId, input) {
      return map(
        await service.proposeFinding(brand(scope, brandId), input, user(scope)),
        toFindingDto,
      );
    },
    async addFindingEvidence(scope, brandId, findingId, evidenceIds) {
      return map(
        await service.addFindingEvidence(
          brand(scope, brandId),
          findingId,
          evidenceIds,
          user(scope),
        ),
        toFindingDto,
      );
    },
    async listPersonas(scope, brandId, query) {
      return map(await service.listPersonas(brand(scope, brandId), query), (rows) =>
        rows.map(toPersonaDto),
      );
    },
    async getPersona(scope, brandId, personaId) {
      return persona(await service.getPersona(brand(scope, brandId), personaId));
    },
    async proposePersona(scope, brandId, input, submit) {
      return persona(
        await service.proposePersona(brand(scope, brandId), input, user(scope), { submit }),
      );
    },
    async submitPersona(scope, brandId, personaId) {
      return persona(await service.submitPersona(brand(scope, brandId), personaId, user(scope)));
    },
    async decidePersona(scope, brandId, personaId, decision, note) {
      return persona(
        await service.decidePersona(brand(scope, brandId), personaId, decision, scope.userId, note),
      );
    },
    async retirePersona(scope, brandId, personaId) {
      return persona(await service.retirePersona(brand(scope, brandId), personaId, user(scope)));
    },
    async ownedAudience(scope, brandId, days) {
      return map(await readModels.ownedAudience(brand(scope, brandId), days), toOwnedAudienceDto);
    },
    async personaLeads(scope, brandId, days) {
      return map(await readModels.personaLeads(brand(scope, brandId), days), toPersonaLeadsDto);
    },
    async recordPlannerExport(scope, brandId, input) {
      return map(
        await service.recordPlannerExport(brand(scope, brandId), input, user(scope)),
        toPlannerExportDetailDto,
      );
    },
    async listPlannerExports(scope, brandId, limit) {
      return map(await service.listPlannerExports(brand(scope, brandId), { limit }), (rows) =>
        rows.map(toPlannerExportDto),
      );
    },
    async getPlannerExport(scope, brandId, exportId) {
      return map(
        await service.getPlannerExport(brand(scope, brandId), exportId),
        toPlannerExportDetailDto,
      );
    },
    async decidePlannerExport(scope, brandId, exportId, decision, note) {
      return map(
        await service.decidePlannerExport(
          brand(scope, brandId),
          exportId,
          decision,
          scope.userId,
          note,
        ),
        toPlannerExportDetailDto,
      );
    },
  };
}

/** Content asks insight whether an item may newly name a persona (ADR 0035 §3). */
export function createPersonaCheck(service: InsightService): PersonaCheck {
  return {
    async personaUse(ref, personaId) {
      const use = await service.personaUse(
        { tenantId: ref.tenantId, brandId: ref.brandId },
        personaId,
      );
      if (use.usable) return { usable: true, audience: use.audience };
      return { usable: false, reason: use.status === 'not_found' ? 'not_found' : 'not_confirmed' };
    },
  };
}

// The analytics LocalDate is a branded YYYY-MM-DD string; the insight domain checks dates itself.
const localDate = (value: string) => value as LocalDate;
const localRange = (range: { readonly from: string; readonly to: string }) => ({
  from: localDate(range.from),
  to: localDate(range.to),
});

/** Booking pages one owned-audience read takes per window at most (4,000 bookings). */
export const MAX_BOOKING_PAGES = 20;
const BOOKED: readonly ('requested' | 'confirmed' | 'completed')[] = [
  'requested',
  'confirmed',
  'completed',
];

/** Midnight in Bangkok of a `YYYY-MM-DD` date (the booking module's own time zone). */
const bangkokStart = (date: string) => new Date(`${date}T00:00:00+07:00`);

/**
 * The owned data insight summarises, through each owning module's public API (ADR 0035 §2):
 * analytics' audience store, the booking module's list and catalogue (ids and counts only, never a
 * customer's details) and the pipeline's ICP settings.
 */
export function createOwnedAudienceSource(deps: {
  readonly analytics: AudienceDataStore;
  readonly catalogue: CatalogueService;
  readonly bookings: BookingService;
  readonly pipeline: Pick<PipelineService, 'getSettings'>;
}): OwnedAudienceSource {
  return {
    searchQueries: (ref, range, limit) =>
      deps.analytics.searchQueries(ref, localRange(range), limit),
    ga4Breakdown: (ref, range, limit) => deps.analytics.ga4Breakdown(ref, localRange(range), limit),
    metaCampaigns: (ref, range, limit) =>
      deps.analytics.metaCampaigns(ref, localRange(range), limit),
    async bookings(ref, range) {
      const scope = { tenantId: ref.tenantId, brandId: ref.brandId };
      const [services, areas] = await Promise.all([
        deps.catalogue.listServices(scope),
        deps.catalogue.listAreas(scope),
      ]);
      if (services.length === 0) return null;
      const serviceNames = new Map(services.map((service) => [service.id, service.name]));
      const areaNames = new Map(areas.map((area) => [area.id, area.name]));
      const byService = new Map<string, number>();
      const byArea = new Map<string, number>();
      const customerIds: (string | null)[] = [];
      const end = bangkokStart(range.to).getTime() + 86_400_000;
      let from = bangkokStart(range.from).getTime();
      while (from < end) {
        const to = Math.min(end, from + MAX_LIST_DAYS * 86_400_000);
        let after: Parameters<BookingService['listBookings']>[2]['after'];
        for (let page = 0; page < MAX_BOOKING_PAGES; page += 1) {
          const listed = await deps.bookings.listBookings(
            scope,
            { from: new Date(from), to: new Date(to), statuses: BOOKED },
            { limit: MAX_BOOKINGS_PAGE, ...(after !== undefined && { after }) },
          );
          if (!listed.ok) throw listed.error;
          for (const booking of listed.value.items) {
            const service = serviceNames.get(booking.serviceId) ?? 'unknown service';
            const area = areaNames.get(booking.areaId) ?? 'unknown area';
            byService.set(service, (byService.get(service) ?? 0) + 1);
            byArea.set(area, (byArea.get(area) ?? 0) + 1);
            customerIds.push(booking.customerId);
          }
          after = listed.value.next;
          if (after === undefined) break;
        }
        from = to;
      }
      const rows = (counts: Map<string, number>) =>
        [...counts.entries()].map(([label, count]) => ({ label, count }));
      return {
        total: customerIds.length,
        services: rows(byService),
        areas: rows(byArea),
        customerIds,
      };
    },
    async icp(ref) {
      const settings = await deps.pipeline.getSettings(ref);
      if (!settings.ok) {
        if (settings.error.code === 'NOT_FOUND') return null;
        throw settings.error;
      }
      if (!settings.value.configured) return null;
      return {
        industries: settings.value.icp.industries,
        sizeBands: settings.value.icp.sizeBands,
        regions: settings.value.icp.regions,
        roles: settings.value.icp.roles,
        notes: settings.value.icp.notes,
      };
    },
  };
}

/** Leads per persona: content's persona items and analytics' content campaigns (ADR 0035 §6). */
export function createPersonaLeadSource(deps: {
  readonly content: ContentInsights;
  readonly analytics: GrowthDataStore;
}): PersonaLeadSource {
  return {
    async personaItems(ref, window, limit) {
      return (await deps.content.personaItems(ref, window, limit)).map((item) => ({
        itemId: item.itemId,
        personaId: item.personaId,
        publishedAt: item.publishedAt,
      }));
    },
    async contentCampaignDays(ref, range, limit) {
      return (await deps.analytics.contentCampaignDays(ref, localRange(range), limit)).map(
        (row) => ({
          date: row.date,
          campaign: row.campaign,
          sessions: row.sessions,
          keyEvents: row.keyEvents,
        }),
      );
    },
    async metaCampaignDays(ref, range, limit) {
      return (await deps.analytics.metaCampaignDays(ref, localRange(range), limit)).map((row) => ({
        date: row.date,
        campaignName: row.campaignName,
        leads: row.leads,
      }));
    },
  };
}
