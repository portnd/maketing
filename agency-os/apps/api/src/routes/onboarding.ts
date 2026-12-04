import {
  BUSINESS_MODELS,
  CLAIM_PACKS,
  ENGINES,
  LEVELS,
  MAX_EVIDENCE_URL_LENGTH,
  MAX_NOTE_CHARS,
  OWNERS,
  REQUIREMENT_KEY_FORMAT,
  STATUSES,
} from '@agency-os/onboarding';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import type { OnboardingPort } from '../ports.js';

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const requirementParams = brandParams.extend({
  key: z.string().max(100).regex(REQUIREMENT_KEY_FORMAT),
});

const requirementView = z.object({
  key: z.string(),
  engine: z.enum(ENGINES),
  label: z.string(),
  howToObtain: z.string(),
  level: z.enum(LEVELS),
  source: z.enum(['auto', 'manual']),
  status: z.enum(STATUSES),
  owner: z.enum(OWNERS),
  note: z.string().optional(),
  evidenceUrl: z.string().optional(),
  updatedAt: z.iso.datetime().optional(),
});

const score = z.number().int().min(0).max(100);

/**
 * Client onboarding and data readiness (ADR 0031): which data each engine needs from a brand,
 * what is there and what is missing. Automatic requirements are derived from Brand Brain and the
 * data connections at read time; people record the status of the manual ones.
 */
export const onboardingRoutes: FastifyPluginCallbackZod<{ onboarding: OnboardingPort }> = (
  app,
  options,
  done,
) => {
  const onboarding = options.onboarding;
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.get(
    '/v1/tenants/:tenantId/brands/:brandId/onboarding/readiness',
    {
      config: { access: access.tenant('brand.read') },
      schema: {
        summary: "A brand's Data Readiness report: score, engine readiness and every requirement",
        description:
          'An engine is ready when all its blockers are provided, verified or not applicable. ' +
          'The score (0–100) weighs blockers 5, important 3, nice-to-have 1, and credits ' +
          'verified 100%, provided 80%, missing or requested 0; not-applicable items are left ' +
          'out. `source: auto` items are derived from Brand Brain and the data connections. Only ' +
          "requirements that apply to the brand's business model count, and engines come in " +
          "its playbook's recommended order (`engineOrder`, ADR 0049). Report only: it gates " +
          'nothing.',
        tags: ['onboarding'],
        params: brandParams,
        response: {
          200: z.object({
            businessModel: z.enum(BUSINESS_MODELS).nullable(),
            claimPacks: z.array(z.enum(CLAIM_PACKS)),
            engineOrder: z.array(z.enum(ENGINES)),
            score,
            engines: z.array(
              z.object({
                engine: z.enum(ENGINES),
                label: z.string(),
                ready: z.boolean(),
                score,
                openBlockers: z.array(z.string()),
              }),
            ),
            requirements: z.array(requirementView),
          }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const report = unwrap(await onboarding.getReadiness(scope, request.params.brandId));
      return {
        businessModel: report.businessModel,
        claimPacks: [...report.claimPacks],
        engineOrder: [...report.engineOrder],
        score: report.score,
        engines: report.engines.map((engine) => ({
          ...engine,
          openBlockers: [...engine.openBlockers],
        })),
        requirements: [...report.requirements],
      };
    },
  );

  app.put(
    '/v1/tenants/:tenantId/brands/:brandId/onboarding/requirements/:key',
    {
      config: { access: access.tenant('brand.write') },
      schema: {
        summary: 'Record the status, owner and evidence of a manual data requirement',
        description:
          'Replaces what was recorded: a field left out is cleared (the owner falls back to the ' +
          "requirement's default). `verified` needs a note or an evidence link. Automatic " +
          'requirements are derived and cannot be set (400); an unknown key is 404. Audited as ' +
          '`onboarding.requirement_status_changed` with the key and status only.',
        tags: ['onboarding'],
        params: requirementParams,
        body: z.strictObject({
          status: z.enum(STATUSES),
          owner: z.enum(OWNERS).optional(),
          note: z.string().max(MAX_NOTE_CHARS).optional(),
          evidenceUrl: z
            .url({ protocol: /^https$/ })
            .max(MAX_EVIDENCE_URL_LENGTH)
            .optional(),
        }),
        response: { 200: requirementView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await onboarding.setRequirementStatus(
          scope,
          request.params.brandId,
          request.params.key,
          request.body,
        ),
      );
    },
  );

  done();
};
