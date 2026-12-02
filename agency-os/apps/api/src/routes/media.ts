import {
  KILL_SWITCH_STATES,
  MAX_ALLOWED_CAMPAIGNS,
  MAX_CHANGE_BP_LIMIT,
  MAX_CHANGES,
  MAX_MONEY_MINOR,
  MAX_NOTE_CHARS,
  MAX_PROPOSAL_VALIDITY_DAYS,
  MAX_RATIONALE_CHARS,
  MAX_SPEND_CAPS,
  PERFORMANCE_WINDOWS,
  PROPOSAL_ACTIONS,
  PROPOSAL_STATUSES,
  RESUME_REASONS,
  STOP_REASONS,
  VIOLATION_CODES,
} from '@agency-os/media/contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { decodeIdCursor, encodeIdCursor } from '../http/cursor.js';
import type { MediaPort } from '../ports.js';

const MAX_LIST_LIMIT = 100;

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const proposalParams = brandParams.extend({ proposalId: z.uuid() });

const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const isoDate = z.iso.date();
const range = z.object({ from: isoDate, to: isoDate });
const count = z.int().nonnegative();
const nullableCount = count.nullable();
const basisPoints = z.int().nullable();
const currency = z.string().regex(/^[A-Z]{3}$/);
const campaignId = z.string().regex(/^[0-9]{1,30}$/);
const money = z.int().min(1).max(MAX_MONEY_MINOR);
const windowDays = z.union([z.literal(PERFORMANCE_WINDOWS[0]), z.literal(PERFORMANCE_WINDOWS[1])]);

const killSwitchView = z.object({
  state: z.enum(KILL_SWITCH_STATES),
  reason: z.string().optional(),
  changedBy: z.uuid().optional(),
  changedAt: z.iso.datetime().optional(),
});

const spendCap = z.strictObject({
  currency,
  dailyCapMinor: money,
  monthlyCapMinor: money,
});

const guardrailsView = z.object({
  configured: z.boolean(),
  maxChangeBp: z.int(),
  proposalValidityDays: z.int(),
  spendCaps: z.array(spendCap),
  allowedCampaignIds: z.array(z.string()),
  killSwitch: killSwitchView,
  settingsUpdatedBy: z.uuid().optional(),
  settingsUpdatedAt: z.iso.datetime().optional(),
});

const periodMetrics = z.object({
  spendMinor: count,
  leads: count,
  purchases: count,
  purchaseValueMinor: count,
  cplMinor: nullableCount.describe('Spend ÷ leads in minor units; null without leads'),
  roasBp: nullableCount.describe('Purchase value ÷ spend in basis points (10,000 = 1.00×)'),
});

const trend = z
  .object({
    spendBp: basisPoints,
    leadsBp: basisPoints,
    purchasesBp: basisPoints,
    cplBp: basisPoints,
    roasBp: basisPoints,
  })
  .describe('Change against the previous window in basis points; null without a base');

const campaignView = z.object({
  campaignId: z.string(),
  campaignName: z.string(),
  currency: z.string(),
  current: periodMetrics,
  previous: periodMetrics,
  trend,
  averageDailySpendMinor: count,
});

const performanceView = z.object({
  windowDays: z.int(),
  asOf: isoDate,
  current: range,
  previous: range,
  budgetMonth: z.object({ month: z.string(), remainingDays: z.int() }),
  campaigns: z.array(campaignView),
  currencies: z.array(
    z.object({
      currency: z.string(),
      current: periodMetrics,
      previous: periodMetrics,
      trend,
      monthToDateSpendMinor: count,
    }),
  ),
  complete: z.boolean(),
});

const budgetChange = z.object({
  campaignId: z.string(),
  campaignName: z.string(),
  currency: z.string(),
  currentDailyBudgetMinor: z.int(),
  proposedDailyBudgetMinor: z.int(),
  deltaMinor: z.int(),
  changeBp: z.int(),
  cited: campaignView.nullable(),
});

const projection = z.object({
  currency: z.string(),
  proposedDailyMinor: count,
  otherCampaignsDailyMinor: count,
  projectedDailyMinor: count,
  dailyCapMinor: nullableCount,
  monthToDateSpendMinor: count,
  remainingDays: z.int(),
  projectedMonthlyMinor: count,
  monthlyCapMinor: nullableCount,
});

const violation = z.object({
  code: z.enum(VIOLATION_CODES),
  campaignId: z.string().optional(),
  currency: z.string().optional(),
  limit: z.int().optional(),
  actual: z.int().optional(),
});

const proposalView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  status: z.enum(PROPOSAL_STATUSES),
  windowDays: z.int(),
  asOf: isoDate,
  changes: z.array(budgetChange),
  projections: z.array(projection),
  rationale: z.string(),
  submission: z
    .object({
      approvalId: z.uuid(),
      submittedAt: z.iso.datetime(),
      submittedBy: actor,
      expiresAt: z.iso.datetime(),
    })
    .optional(),
  decision: z
    .object({
      outcome: z.enum(['approved', 'rejected']),
      by: z.uuid(),
      at: z.iso.datetime(),
      note: z.string().optional(),
    })
    .optional(),
  application: z.object({ by: z.uuid(), at: z.iso.datetime(), note: z.string() }).optional(),
  expiredAt: z.iso.datetime().optional(),
  allowedActions: z.array(z.enum(PROPOSAL_ACTIONS)),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const proposalBody = z.strictObject({
  windowDays: windowDays.default(7),
  changes: z
    .array(
      z.strictObject({
        campaignId,
        currentDailyBudgetMinor: money,
        proposedDailyBudgetMinor: money,
      }),
    )
    .min(1)
    .max(MAX_CHANGES),
  rationale: z.string().min(1).max(MAX_RATIONALE_CHARS),
});

const PROPOSAL_RULES =
  'Each change names a campaign on the allow-list that appears in the performance view, its ' +
  'current daily budget as read in Ads Manager and the proposed one (minor units). Refused ' +
  '(409) while the kill switch is stopped, without guardrails, or when a change exceeds the ' +
  'maximum change or a currency its daily or monthly cap; `POST …/proposals/preview` lists ' +
  'every violation.';

/**
 * Media Engine L1 (ADR 0042): guardrails, the kill switch, a deterministic performance view and
 * budget proposals that a person approves and applies by hand in Ads Manager. Nothing here
 * writes to an ad platform.
 */
export const mediaRoutes: FastifyPluginCallbackZod<{ media: MediaPort }> = (app, options, done) => {
  const media = options.media;
  const base = '/v1/tenants/:tenantId/brands/:brandId/media';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.get(
    `${base}/guardrails`,
    {
      config: { access: access.tenant('media.read') },
      schema: {
        summary: "A brand's guardrails and kill switch",
        description: 'Unconfigured (no caps, no allowed campaigns) until someone saves them.',
        tags: ['media'],
        params: brandParams,
        response: { 200: guardrailsView },
      },
    },
    async (request) =>
      unwrap(
        await media.getGuardrails(requireTenantScope(request.principal), request.params.brandId),
      ),
  );

  app.put(
    `${base}/guardrails`,
    {
      config: { access: access.tenant('media.approve') },
      schema: {
        summary:
          'Set the guardrails: caps per currency, maximum change, validity, allowed campaigns',
        description:
          'Replaces the settings (the kill switch is unchanged). Audited as ' +
          '`media.guardrails_updated` with every value. Caps are minor units, daily ≥ 1 and ' +
          'monthly ≥ daily; the maximum change is in basis points of a campaign’s current daily ' +
          'budget (3,000 = 30%).',
        tags: ['media'],
        params: brandParams,
        body: z.strictObject({
          maxChangeBp: z.int().min(1).max(MAX_CHANGE_BP_LIMIT),
          proposalValidityDays: z.int().min(1).max(MAX_PROPOSAL_VALIDITY_DAYS),
          spendCaps: z.array(spendCap).max(MAX_SPEND_CAPS),
          allowedCampaignIds: z.array(campaignId).max(MAX_ALLOWED_CAMPAIGNS),
        }),
        response: { 200: guardrailsView },
      },
    },
    async (request) =>
      unwrap(
        await media.updateGuardrails(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  app.put(
    `${base}/kill-switch`,
    {
      config: { access: access.tenant('media.kill') },
      schema: {
        summary: 'Stop or resume the kill switch',
        description:
          'A recorded instruction: v1 does not write to ad platforms, so a person must also pause ' +
          'the campaigns in Ads Manager. While stopped, no proposal can be drafted, submitted or ' +
          'approved. The reason is from a closed list (stop: ' +
          `${STOP_REASONS.join(', ')}; resume: ${RESUME_REASONS.join(', ')}). 409 when the ` +
          'switch is already in that state. Audited and announced as ' +
          '`media.kill_switch_stopped` / `media.kill_switch_resumed`.',
        tags: ['media'],
        params: brandParams,
        body: z.strictObject({
          state: z.enum(KILL_SWITCH_STATES),
          reason: z.enum([...STOP_REASONS, ...RESUME_REASONS]),
        }),
        response: { 200: guardrailsView },
      },
    },
    async (request) =>
      unwrap(
        await media.setKillSwitch(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  app.get(
    `${base}/performance`,
    {
      config: { access: access.tenant('media.read') },
      schema: {
        summary: 'Campaign performance over the last 7 or 28 days, against the window before',
        description:
          'Meta Ads per campaign from the analytics warehouse, ending yesterday (Bangkok): ' +
          'spend, leads, purchases, CPL and ROAS with trends. Integer arithmetic, rounded half ' +
          'away from zero once. `complete` is false when the report hit its row cap.',
        tags: ['media'],
        params: brandParams,
        querystring: z.object({
          window: z.coerce.number().pipe(windowDays).default(7).describe('Window in days: 7 or 28'),
        }),
        response: {
          200: performanceView.extend({
            campaigns: z.array(campaignView.extend({ automationAllowed: z.boolean() })),
            guardrailsConfigured: z.boolean(),
            killSwitch: killSwitchView,
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await media.performance(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query.window,
        ),
      ),
  );

  app.post(
    `${base}/proposals/preview`,
    {
      config: { access: access.tenant('media.write') },
      schema: {
        summary: 'Check a budget proposal against the guardrails without saving it',
        description: `Returns the changes with the numbers they cite, the projected daily and monthly spend per currency against its caps, and every violation. ${PROPOSAL_RULES}`,
        tags: ['media'],
        params: brandParams,
        body: proposalBody,
        response: {
          200: z.object({
            windowDays: z.int(),
            asOf: isoDate,
            allowed: z.boolean(),
            changes: z.array(budgetChange),
            projections: z.array(projection),
            violations: z.array(violation),
            killSwitch: killSwitchView,
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await media.previewProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  app.get(
    `${base}/proposals`,
    {
      config: { access: access.tenant('media.read') },
      schema: {
        summary: 'Budget proposals of a brand, newest first',
        description:
          'A pending or approved proposal past its deadline is shown, and filtered, as expired.',
        tags: ['media'],
        params: brandParams,
        querystring: z.object({
          status: z.enum(PROPOSAL_STATUSES).optional(),
          limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
          cursor: z.string().max(256).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(proposalView),
            nextCursor: z.string().optional(),
            killSwitch: killSwitchView,
          }),
        },
      },
    },
    async (request) => {
      const before =
        request.query.cursor === undefined ? undefined : decodeIdCursor(request.query.cursor);
      if (before && !before.ok) throw before.error;
      const page = unwrap(
        await media.listProposals(requireTenantScope(request.principal), request.params.brandId, {
          status: request.query.status,
          limit: request.query.limit,
          before: before?.ok === true ? before.value : undefined,
        }),
      );
      return {
        items: page.items,
        ...(page.nextBefore !== undefined && { nextCursor: encodeIdCursor(page.nextBefore) }),
        killSwitch: page.killSwitch,
      };
    },
  );

  app.post(
    `${base}/proposals`,
    {
      config: { access: access.tenant('media.write') },
      schema: {
        summary: 'Draft a budget proposal',
        description: `Stores the performance view it cites (the window ending yesterday) with it. Credited to the caller and audited as \`media.proposal_drafted\`. ${PROPOSAL_RULES}`,
        tags: ['media'],
        params: brandParams,
        body: proposalBody,
        response: { 201: proposalView },
      },
    },
    async (request, reply) => {
      const proposal = unwrap(
        await media.draftProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(201).send(proposal);
    },
  );

  app.get(
    `${base}/proposals/:proposalId`,
    {
      config: { access: access.tenant('media.read') },
      schema: {
        summary: 'One budget proposal with the whole performance view it cites',
        tags: ['media'],
        params: proposalParams,
        response: {
          200: proposalView.extend({ snapshot: performanceView, killSwitch: killSwitchView }),
        },
      },
    },
    async (request) =>
      unwrap(
        await media.getProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.proposalId,
        ),
      ),
  );

  app.put(
    `${base}/proposals/:proposalId`,
    {
      config: { access: access.tenant('media.write') },
      schema: {
        summary: 'Rewrite a draft against a fresh performance view',
        description: `Drafts only (409 otherwise). ${PROPOSAL_RULES}`,
        tags: ['media'],
        params: proposalParams,
        body: proposalBody,
        response: { 200: proposalView },
      },
    },
    async (request) =>
      unwrap(
        await media.updateProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.proposalId,
          request.body,
        ),
      ),
  );

  app.delete(
    `${base}/proposals/:proposalId`,
    {
      config: { access: access.tenant('media.write') },
      schema: {
        summary: 'Delete a draft',
        description: 'Drafts only (409 otherwise): everything submitted stays as the record.',
        tags: ['media'],
        params: proposalParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      unwrap(
        await media.deleteProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.proposalId,
        ),
      );
      return reply.code(204).send(null);
    },
  );

  app.post(
    `${base}/proposals/:proposalId/submit`,
    {
      config: { access: access.tenant('media.write') },
      schema: {
        summary: 'Submit a draft for approval (draft → pending_approval)',
        description:
          'Re-checks the guardrails and the kill switch, opens a `media.budget_proposal` approval ' +
          'request that expires with the proposal (the guardrails’ validity in days) and emits ' +
          '`media.proposal_submitted`, in one transaction. 409 on a violation.',
        tags: ['media'],
        params: proposalParams,
        response: { 200: proposalView },
      },
    },
    async (request) =>
      unwrap(
        await media.submitProposal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.proposalId,
        ),
      ),
  );

  for (const decision of ['approve', 'reject'] as const) {
    app.post(
      `${base}/proposals/:proposalId/${decision}`,
      {
        config: { access: access.tenant('media.approve') },
        schema: {
          summary:
            decision === 'approve'
              ? 'Approve a pending proposal (pending_approval → approved)'
              : 'Reject a pending proposal (pending_approval → rejected)',
          description:
            decision === 'approve'
              ? 'Re-checks the current guardrails and the kill switch (409 on a violation), decides the approval request in the same transaction and emits `media.proposal_approved`. A person then changes the budgets in Ads Manager and marks it applied.'
              : 'Always possible, even while the kill switch is stopped. Emits `media.proposal_rejected`.',
          tags: ['media'],
          params: proposalParams,
          body: z.strictObject({ note: z.string().max(MAX_NOTE_CHARS).optional() }),
          response: { 200: proposalView },
        },
      },
      async (request) =>
        unwrap(
          await media.decideProposal(
            requireTenantScope(request.principal),
            request.params.brandId,
            request.params.proposalId,
            { decision, note: request.body.note },
          ),
        ),
    );
  }

  app.post(
    `${base}/proposals/:proposalId/mark-applied`,
    {
      config: { access: access.tenant('media.approve') },
      schema: {
        summary:
          'Record that the budgets were changed in Ads Manager (approved → applied_manually)',
        description:
          'The note says what was changed. 409 unless approved and within its validity. Emits ' +
          '`media.proposal_applied`.',
        tags: ['media'],
        params: proposalParams,
        body: z.strictObject({ note: z.string().min(1).max(MAX_NOTE_CHARS) }),
        response: { 200: proposalView },
      },
    },
    async (request) =>
      unwrap(
        await media.markApplied(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.proposalId,
          request.body.note,
        ),
      ),
  );

  done();
};
