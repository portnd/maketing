import { MAX_META_ADS_ROWS, type MetaAdsReportService } from '@agency-os/analytics';
import type { BrandBrainService } from '@agency-os/brand-brain';
import {
  allowedActions,
  type BrandId,
  type BrandSource,
  type BudgetProposal,
  type BudgetProposalId,
  type CampaignPerformance,
  type Guardrails,
  type KillSwitch,
  type MediaService,
  type PerformanceSource,
  type PerformanceView,
  type ProposalDetails,
} from '@agency-os/media';
import { map, ok, type AppError, type Result } from '@agency-os/kernel';
import type {
  BudgetProposalDto,
  CampaignPerformanceDto,
  GuardrailsDto,
  KillSwitchDto,
  MediaPort,
  PerformanceViewDto,
  ProposalInputDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * The Media Engine in the composition root (ADR 0042). The brand comes from Brand Brain's public
 * service and the campaign days from the analytics module's Meta Ads report, never their tables.
 */
export function createMediaBrandSource(
  brandBrain: Pick<BrandBrainService, 'getBrand'>,
): BrandSource {
  return {
    async brandExists(ref) {
      const found = await brandBrain.getBrand(ref);
      if (found.ok) return true;
      if (found.error.code === 'NOT_FOUND') return false;
      throw found.error;
    },
  };
}

/**
 * Campaign days from the analytics report. A report that fills its row cap may have dropped days,
 * so the view is marked incomplete and no proposal can rest on it.
 */
export function createMediaPerformanceSource(
  report: Pick<MetaAdsReportService, 'metaAdsDaily'>,
): PerformanceSource {
  return {
    async campaignDays(ref, range) {
      const days = await report.metaAdsDaily({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        from: range.from,
        to: range.to,
      });
      // The media service only asks for ranges it built (at most 59 days): a refusal is a bug.
      if (!days.ok) throw days.error;
      return {
        rows: days.value.map((day) => ({
          date: day.date,
          campaignId: day.campaignId,
          campaignName: day.campaignName,
          currency: day.currency,
          spendMinor: day.spendMinor,
          leads: day.leads,
          purchases: day.purchases,
          purchaseValueMinor: day.purchaseValueMinor,
        })),
        complete: days.value.length < MAX_META_ADS_ROWS,
      };
    },
  };
}

export function toKillSwitchDto(killSwitch: KillSwitch): KillSwitchDto {
  return {
    state: killSwitch.state,
    ...(killSwitch.reason !== null && { reason: killSwitch.reason }),
    ...(killSwitch.changedBy !== null && { changedBy: killSwitch.changedBy }),
    ...(killSwitch.changedAt !== null && { changedAt: killSwitch.changedAt.toISOString() }),
  };
}

export function toGuardrailsDto(guardrails: Guardrails): GuardrailsDto {
  return {
    configured: guardrails.configured,
    maxChangeBp: guardrails.maxChangeBp,
    proposalValidityDays: guardrails.proposalValidityDays,
    spendCaps: guardrails.spendCaps.map((cap) => ({ ...cap })),
    allowedCampaignIds: [...guardrails.allowedCampaignIds],
    killSwitch: toKillSwitchDto(guardrails.killSwitch),
    ...(guardrails.settingsUpdatedBy !== null && {
      settingsUpdatedBy: guardrails.settingsUpdatedBy,
    }),
    ...(guardrails.settingsUpdatedAt !== null && {
      settingsUpdatedAt: guardrails.settingsUpdatedAt.toISOString(),
    }),
  };
}

function toCampaignDto(campaign: CampaignPerformance): CampaignPerformanceDto {
  return {
    campaignId: campaign.campaignId,
    campaignName: campaign.campaignName,
    currency: campaign.currency,
    current: { ...campaign.current },
    previous: { ...campaign.previous },
    trend: { ...campaign.trend },
    averageDailySpendMinor: campaign.averageDailySpendMinor,
  };
}

export function toPerformanceViewDto(view: PerformanceView): PerformanceViewDto {
  return {
    windowDays: view.windowDays,
    asOf: view.asOf,
    current: { ...view.current },
    previous: { ...view.previous },
    budgetMonth: { ...view.budgetMonth },
    campaigns: view.campaigns.map(toCampaignDto),
    currencies: view.currencies.map((currency) => ({
      currency: currency.currency,
      current: { ...currency.current },
      previous: { ...currency.previous },
      trend: { ...currency.trend },
      monthToDateSpendMinor: currency.monthToDateSpendMinor,
    })),
    complete: view.complete,
  };
}

/** The campaign's numbers in a view, as a proposal cites them; null when it is not there. */
function cited(view: PerformanceView, campaignId: string): CampaignPerformanceDto | null {
  const campaign = view.campaigns.find((entry) => entry.campaignId === campaignId);
  return campaign === undefined ? null : toCampaignDto(campaign);
}

export function toProposalDto(
  proposal: BudgetProposal,
  now: Date,
  killSwitch: KillSwitch,
): BudgetProposalDto {
  return {
    id: proposal.id,
    brandId: proposal.brandId,
    status: proposal.status,
    windowDays: proposal.windowDays,
    asOf: proposal.snapshot.asOf,
    changes: proposal.changes.map((change) => ({
      ...change,
      cited: cited(proposal.snapshot, change.campaignId),
    })),
    projections: proposal.projections.map((projection) => ({ ...projection })),
    rationale: proposal.rationale,
    ...(proposal.submission !== null && {
      submission: {
        approvalId: proposal.submission.approvalId,
        submittedAt: proposal.submission.at.toISOString(),
        submittedBy: proposal.submission.by,
        expiresAt: proposal.submission.expiresAt.toISOString(),
      },
    }),
    ...(proposal.decision !== null && {
      decision: {
        outcome: proposal.decision.outcome,
        by: proposal.decision.by,
        at: proposal.decision.at.toISOString(),
        ...(proposal.decision.note !== null && { note: proposal.decision.note }),
      },
    }),
    ...(proposal.application !== null && {
      application: {
        by: proposal.application.by,
        at: proposal.application.at.toISOString(),
        note: proposal.application.note,
      },
    }),
    ...(proposal.expiredAt !== null && { expiredAt: proposal.expiredAt.toISOString() }),
    allowedActions: allowedActions(proposal, now, killSwitch.state),
    createdBy: proposal.createdBy,
    createdAt: proposal.createdAt.toISOString(),
    updatedAt: proposal.updatedAt.toISOString(),
  };
}

/** Adapts the media service to the HTTP layer's port. Every call acts as the signed-in user. */
export function createMediaAdapter(service: MediaService): MediaPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const proposalRef = (scope: TenantAccessScope, brandId: string, proposalId: string) => ({
    ...brand(scope, brandId),
    proposalId: proposalId as BudgetProposalId,
  });
  const drafting = (scope: TenantAccessScope, brandId: string, input: ProposalInputDto) => ({
    ...brand(scope, brandId),
    windowDays: input.windowDays,
    input: { changes: input.changes, rationale: input.rationale },
    actor: { type: 'user' as const, id: scope.userId },
  });
  const written = (result: Result<ProposalDetails, AppError>) =>
    map(result, ({ proposal, now, killSwitch }) => toProposalDto(proposal, now, killSwitch));

  return {
    async getGuardrails(scope, brandId) {
      return map(await service.getGuardrails(brand(scope, brandId)), toGuardrailsDto);
    },

    async updateGuardrails(scope, brandId, settings) {
      const saved = await service.updateGuardrails({
        ...brand(scope, brandId),
        settings,
        userId: scope.userId,
      });
      return map(saved, toGuardrailsDto);
    },

    async setKillSwitch(scope, brandId, change) {
      const saved = await service.setKillSwitch({
        ...brand(scope, brandId),
        state: change.state,
        reason: change.reason,
        userId: scope.userId,
      });
      return map(saved, toGuardrailsDto);
    },

    async performance(scope, brandId, windowDays) {
      const report = await service.performance({ ...brand(scope, brandId), windowDays });
      return map(report, ({ view, guardrails }) => {
        const allowed = new Set(guardrails.allowedCampaignIds);
        const dto = toPerformanceViewDto(view);
        return {
          ...dto,
          campaigns: dto.campaigns.map((campaign) => ({
            ...campaign,
            automationAllowed: allowed.has(campaign.campaignId),
          })),
          guardrailsConfigured: guardrails.configured,
          killSwitch: toKillSwitchDto(guardrails.killSwitch),
        };
      });
    },

    async previewProposal(scope, brandId, input) {
      const { actor: _actor, ...command } = drafting(scope, brandId, input);
      const preview = await service.previewProposal(command);
      return map(preview, ({ view, assessment, guardrails }) => ({
        windowDays: view.windowDays,
        asOf: view.asOf,
        allowed: assessment.violations.length === 0,
        changes: assessment.changes.map((change) => ({
          ...change,
          cited: cited(view, change.campaignId),
        })),
        projections: assessment.projections.map((projection) => ({ ...projection })),
        violations: assessment.violations.map((violation) => ({ ...violation })),
        killSwitch: toKillSwitchDto(guardrails.killSwitch),
      }));
    },

    async listProposals(scope, brandId, query) {
      const page = await service.listProposals({
        ...brand(scope, brandId),
        status: query.status,
        limit: query.limit,
        before: query.before as BudgetProposalId | undefined,
      });
      return map(page, (value) => ({
        items: value.items.map((proposal) => toProposalDto(proposal, value.now, value.killSwitch)),
        ...(value.nextBefore !== undefined && { nextBefore: value.nextBefore }),
        killSwitch: toKillSwitchDto(value.killSwitch),
      }));
    },

    async draftProposal(scope, brandId, input) {
      return written(await service.draftProposal(drafting(scope, brandId, input)));
    },

    async getProposal(scope, brandId, proposalId) {
      const details = await service.getProposal(proposalRef(scope, brandId, proposalId));
      return map(details, ({ proposal, now, killSwitch }) => ({
        ...toProposalDto(proposal, now, killSwitch),
        snapshot: toPerformanceViewDto(proposal.snapshot),
        killSwitch: toKillSwitchDto(killSwitch),
      }));
    },

    async updateProposal(scope, brandId, proposalId, input) {
      const updated = await service.updateProposal({
        ...drafting(scope, brandId, input),
        proposalId: proposalId as BudgetProposalId,
      });
      return written(updated);
    },

    async deleteProposal(scope, brandId, proposalId) {
      const deleted = await service.deleteProposal({
        ...proposalRef(scope, brandId, proposalId),
        actor: { type: 'user', id: scope.userId },
      });
      return deleted.ok ? ok(null) : deleted;
    },

    async submitProposal(scope, brandId, proposalId) {
      const submitted = await service.submitProposal({
        ...proposalRef(scope, brandId, proposalId),
        actor: { type: 'user', id: scope.userId },
      });
      return written(submitted);
    },

    async decideProposal(scope, brandId, proposalId, decision) {
      const command = {
        ...proposalRef(scope, brandId, proposalId),
        userId: scope.userId,
        note: decision.note,
      };
      const decided =
        decision.decision === 'approve'
          ? await service.approveProposal(command)
          : await service.rejectProposal(command);
      return written(decided);
    },

    async markApplied(scope, brandId, proposalId, note) {
      const applied = await service.markApplied({
        ...proposalRef(scope, brandId, proposalId),
        userId: scope.userId,
        note,
      });
      return written(applied);
    },
  };
}
