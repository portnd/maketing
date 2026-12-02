import type { BrandBrainService } from '@agency-os/brand-brain';
import {
  allowedActions,
  type BrandId,
  type BrandSource,
  type ContentFieldsInput,
  type ContentItem,
  type ContentItemId,
  type ContentService,
  type GuardrailCheck,
  type RecordedMetrics,
} from '@agency-os/content';
import { map, type AppError, type Result } from '@agency-os/kernel';
import type {
  ContentFieldsDto,
  ContentItemDto,
  ContentPort,
  GuardrailCheckDto,
  RecordedMetricsDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * The Content Engine in the composition root (ADR 0037). The guardrails come from Brand Brain's
 * public service (the approved profile), never its tables.
 */
export function createContentBrandSource(
  brandBrain: Pick<BrandBrainService, 'getBrand' | 'getApprovedProfile'>,
): BrandSource {
  /** NOT_FOUND is an answer here; any other failure is not, so it propagates. */
  function orNull<T>(result: Result<T, AppError>): T | null {
    if (result.ok) return result.value;
    if (result.error.code === 'NOT_FOUND') return null;
    throw result.error;
  }
  return {
    async brandExists(ref) {
      return orNull(await brandBrain.getBrand(ref)) !== null;
    },
    async approvedGuardrails(ref) {
      const approved = orNull(await brandBrain.getApprovedProfile(ref));
      if (approved === null) return null;
      return {
        profileVersion: approved.version,
        prohibitedClaims: approved.profile.guardrails.prohibitedClaims,
        avoidTerms: approved.profile.voice.avoidTerms,
        requiredDisclaimers: approved.profile.guardrails.requiredDisclaimers,
      };
    },
  };
}

export function toGuardrailCheckDto(check: GuardrailCheck): GuardrailCheckDto {
  return {
    profileVersion: check.profileVersion,
    checkedAt: check.checkedAt.toISOString(),
    findings: check.findings.map((finding) => ({
      kind: finding.kind,
      term: finding.term,
      field: finding.field,
      ...(finding.index !== null && { index: finding.index }),
      start: finding.start,
      end: finding.end,
    })),
    missingDisclaimers: [...check.missingDisclaimers],
    truncated: check.truncated,
  };
}

export function toContentItemDto(item: ContentItem): ContentItemDto {
  return {
    id: item.id,
    brandId: item.brandId,
    format: item.format,
    channel: item.channel,
    audience: item.audience,
    language: item.language,
    title: item.title,
    body: item.body,
    hashtags: [...item.hashtags],
    ...(item.mediaNotes !== null && { mediaNotes: item.mediaNotes }),
    mediaLinks: [...item.mediaLinks],
    status: item.status,
    ...(item.plannedAt !== null && { plannedAt: item.plannedAt.toISOString() }),
    ...(item.liveUrl !== null && { liveUrl: item.liveUrl }),
    ...(item.publishedAt !== null && { publishedAt: item.publishedAt.toISOString() }),
    ...(item.guardrailCheck !== null && {
      guardrailCheck: toGuardrailCheckDto(item.guardrailCheck),
    }),
    ...(item.review !== null && {
      review: {
        approvalId: item.review.approvalId,
        submittedAt: item.review.submittedAt.toISOString(),
        submittedBy: item.review.submittedBy,
      },
    }),
    ...(item.decision !== null && {
      decision: {
        outcome: item.decision.outcome,
        by: item.decision.by,
        at: item.decision.at.toISOString(),
        ...(item.decision.comment !== null && { comment: item.decision.comment }),
      },
    }),
    allowedActions: allowedActions(item.status),
    createdBy: item.createdBy,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export function toRecordedMetricsDto(metrics: RecordedMetrics): RecordedMetricsDto {
  return {
    reach: metrics.reach,
    engagements: metrics.engagements,
    linkClicks: metrics.linkClicks,
    bookings: metrics.bookings,
    recordedAt: metrics.recordedAt.toISOString(),
    recordedBy: metrics.recordedBy,
  };
}

/** HTTP fields to the module's input: ISO times become instants; null still clears. */
export function toFieldsInput(dto: ContentFieldsDto): ContentFieldsInput {
  return {
    format: dto.format,
    channel: dto.channel,
    audience: dto.audience,
    language: dto.language,
    title: dto.title,
    body: dto.body,
    hashtags: dto.hashtags,
    mediaNotes: dto.mediaNotes,
    mediaLinks: dto.mediaLinks,
    plannedAt:
      dto.plannedAt === undefined || dto.plannedAt === null
        ? dto.plannedAt
        : new Date(dto.plannedAt),
  };
}

/** Adapts the content service to the HTTP layer's port. Every call acts as the signed-in user. */
export function createContentAdapter(service: ContentService): ContentPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const acting = (scope: TenantAccessScope, brandId: string, itemId: string) => ({
    ...brand(scope, brandId),
    itemId: itemId as ContentItemId,
    actor: { type: 'user' as const, id: scope.userId },
  });

  return {
    async listItems(scope, brandId, query) {
      const page = await service.listItems({
        ...brand(scope, brandId),
        status: query.status,
        limit: query.limit,
        before: query.before as ContentItemId | undefined,
      });
      return map(page, (value) => ({
        items: value.items.map(toContentItemDto),
        ...(value.nextBefore !== undefined && { nextBefore: value.nextBefore }),
      }));
    },

    async createItem(scope, brandId, input) {
      const created = await service.createItem({
        ...brand(scope, brandId),
        input: toFieldsInput(input),
        status: input.status,
        actor: { type: 'user', id: scope.userId },
      });
      return map(created, toContentItemDto);
    },

    async getItem(scope, brandId, itemId) {
      const found = await service.getItem({
        ...brand(scope, brandId),
        itemId: itemId as ContentItemId,
      });
      return map(found, ({ item, metrics }) => ({
        ...toContentItemDto(item),
        ...(metrics !== null && { metrics: toRecordedMetricsDto(metrics) }),
      }));
    },

    async updateItem(scope, brandId, itemId, input) {
      const updated = await service.updateItem({
        ...acting(scope, brandId, itemId),
        input: toFieldsInput(input),
      });
      return map(updated, toContentItemDto);
    },

    async checkGuardrails(scope, brandId, itemId) {
      return map(
        await service.checkGuardrails(acting(scope, brandId, itemId)),
        toGuardrailCheckDto,
      );
    },

    async act(scope, brandId, itemId, action) {
      const command = acting(scope, brandId, itemId);
      const moved =
        action === 'start_draft'
          ? await service.startDraft(command)
          : action === 'submit'
            ? await service.submit(command)
            : action === 'unschedule'
              ? await service.unschedule(command)
              : action === 'archive'
                ? await service.archive(command)
                : await service.revise(command);
      return map(moved, toContentItemDto);
    },

    async decide(scope, brandId, itemId, decision) {
      const command = {
        ...brand(scope, brandId),
        itemId: itemId as ContentItemId,
        userId: scope.userId,
      };
      const decided =
        decision.outcome === 'approve'
          ? await service.approve({ ...command, comment: decision.comment })
          : await service.requestChanges({ ...command, comment: decision.comment ?? '' });
      return map(decided, toContentItemDto);
    },

    async schedule(scope, brandId, itemId, plannedAt) {
      const scheduled = await service.schedule({
        ...acting(scope, brandId, itemId),
        plannedAt: new Date(plannedAt),
      });
      return map(scheduled, toContentItemDto);
    },

    async publish(scope, brandId, itemId, publication) {
      const published = await service.publish({
        ...acting(scope, brandId, itemId),
        liveUrl: publication.liveUrl,
        publishedAt:
          publication.publishedAt === undefined ? undefined : new Date(publication.publishedAt),
      });
      return map(published, toContentItemDto);
    },

    async calendar(scope, brandId, query) {
      const view = await service.calendar({ ...brand(scope, brandId), ...query });
      return map(view, ({ window, items }) => ({
        period: window.period,
        from: window.from,
        to: window.to,
        items: items.map(toContentItemDto),
      }));
    },

    async recordMetrics(scope, brandId, itemId, metrics) {
      const recorded = await service.recordMetrics({
        ...acting(scope, brandId, itemId),
        metrics,
      });
      return map(recorded, toRecordedMetricsDto);
    },

    async metricsSummary(scope, brandId, range) {
      const rows = await service.metricsSummary({ ...brand(scope, brandId), ...range });
      return map(rows, (value) => value.map((row) => ({ ...row })));
    },
  };
}
