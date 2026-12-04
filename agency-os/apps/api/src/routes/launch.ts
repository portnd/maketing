import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { access, requireTenantScope } from '../http/access.js';
import type { Permission } from '../auth/permissions.js';
import type { LaunchPort } from '../ports.js';
import { intakeBody, projectViewDto, reopenBody } from './launch-schemas.js';
import { brandParams } from './research-schemas.js';

/**
 * Website launches (ADR 0044 as amended by ADR 0047, ACTION_PLAN §8.15): one per brand, the stage
 * machine from intake to strategy. Research is the brand's research program
 * (`/brands/:brandId/research`): a launch waits at research until it is approved and records the
 * dossier version it consumes when the strategy starts. No model calls.
 */
export const launchRoutes: FastifyPluginCallbackZod<{ launch: LaunchPort }> = (
  app,
  options,
  done,
) => {
  const launch = options.launch;
  const base = '/v1/tenants/:tenantId/brands/:brandId/launch';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  const tags = ['launch'];

  app.get(
    base,
    {
      config: { access: access.tenant('web.launch.read') },
      schema: {
        summary: "The brand's launch project: stage, brief, history, research and next step",
        description:
          'What an agent needs to carry on: the stage, the brand research it waits on or ' +
          'consumed, and the MCP prompt for the work it waits on. 404 `launch_project_not_found` ' +
          'before the first intake.',
        tags,
        params: brandParams,
        response: { 200: projectViewDto },
      },
    },
    async (request) =>
      unwrap(
        await launch.getProject(requireTenantScope(request.principal), request.params.brandId),
      ),
  );

  app.put(
    `${base}/intake`,
    {
      config: { access: access.tenant('web.launch.manage') },
      schema: {
        summary: 'Save the launch brief (a new version), creating the project on the first save',
        description:
          'D14: 1–3 goals; one audience each of b2c and b2b, each measured by a conversion the ' +
          "brand's playbook allows for the audience (409 `conversion_audience_mismatch` with " +
          'the allowed list, ADR 0049); the current site (https) or null; up to 10 constraints. ' +
          'Health segmentation is refused only with the health_wellness claim pack. The 28/90-day ' +
          'baseline is captured from analytics with each save. Only at intake (409 ' +
          '`brief_locked`). Research does not wait for the intake (ADR 0047).',
        tags,
        params: brandParams,
        body: intakeBody,
        response: { 200: projectViewDto },
      },
    },
    async (request) =>
      unwrap(
        await launch.saveIntake(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  const step = (
    path: string,
    summary: string,
    permission: Permission,
    run: (
      scope: ReturnType<typeof requireTenantScope>,
      brandId: string,
    ) => ReturnType<LaunchPort['getProject']>,
  ) => {
    app.post(
      `${base}/${path}`,
      {
        config: { access: access.tenant(permission) },
        schema: { summary, tags, params: brandParams, response: { 200: projectViewDto } },
      },
      async (request) =>
        unwrap(await run(requireTenantScope(request.principal), request.params.brandId)),
    );
  };

  step(
    'intake/approve',
    'Approve the intake: the launch moves to research',
    'web.launch.manage',
    (scope, brandId) => launch.approveIntake(scope, brandId),
  );
  step(
    'strategy/start',
    'Start the strategy on the brand’s approved research (409 `research_not_approved`)',
    'web.launch.manage',
    (scope, brandId) => launch.startStrategy(scope, brandId),
  );

  app.post(
    `${base}/reopen`,
    {
      config: { access: access.tenant('web.launch.manage') },
      schema: {
        summary: 'Go back to intake or research, with a reason from the list',
        description: 'Going back to research drops the research dossier the launch consumed.',
        tags,
        params: brandParams,
        body: reopenBody,
        response: { 200: projectViewDto },
      },
    },
    async (request) =>
      unwrap(
        await launch.reopen(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  done();
};
