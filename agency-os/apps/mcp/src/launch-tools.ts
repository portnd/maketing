import {
  findHealthTerms,
  GOALS_BY_AUDIENCE,
  HEALTH_REFRAME_HINT,
} from '@agency-os/insight/contract';
import {
  AUDIENCES,
  LEAD_GOALS,
  MAX_AUDIENCE_DESCRIPTION_CHARS,
  MAX_CONSTRAINT_CHARS,
  MAX_CONSTRAINTS,
  MAX_GOAL_CHARS,
  MAX_GOALS,
  MAX_URL_LENGTH,
} from '@agency-os/web/contract';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ApiError, type AgencyApi } from './api.js';
import { failure, refusal, result } from './tool-results.js';

/**
 * Launch tools (ADR 0044 as amended by ADR 0046): the chat reads where a website launch stands
 * and saves the intake brief. Research is the brand's research program (research-tools.ts): a
 * launch waits at research until it is approved, then a person starts the strategy in the Ops
 * Console. The same contract the API enforces is checked first.
 */

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const ADDS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const tenantId = z.uuid().describe('Workspace id, from list_workspaces');
export const brandId = z.uuid().describe('Brand id, from list_brands');
export const https = z.url({ protocol: /^https$/ }).max(MAX_URL_LENGTH);

/** The fields of a launch brief and of a research scope (D14): the same contract. */
export const briefFields = {
  goals: z.array(z.string().min(1).max(MAX_GOAL_CHARS)).min(1).max(MAX_GOALS),
  audiences: z
    .array(
      z.object({
        audience: z.enum(AUDIENCES),
        primaryConversion: z.enum(LEAD_GOALS),
        description: z.string().min(1).max(MAX_AUDIENCE_DESCRIPTION_CHARS),
      }),
    )
    .min(1)
    .max(AUDIENCES.length),
  currentSiteUrl: https.nullable().optional().describe('The brand’s current site, or null'),
  constraints: z.array(z.string().min(1).max(MAX_CONSTRAINT_CHARS)).max(MAX_CONSTRAINTS).optional(),
};

/** What a refusal means for the launch tools, by the API's reason. */
const CONFLICTS: Readonly<Record<string, string>> = {
  brief_locked: 'the brief can change only at intake; ask a strategist to go back to intake first',
  conversion_audience_mismatch:
    'a B2C audience converts by line_add or booking_request, a B2B audience by b2b_quote',
  health_condition_segmentation: `it names a health condition. ${HEALTH_REFRAME_HINT}`,
  research_not_approved:
    'the brand research is not approved yet; finish it with the research_market_and_audience prompt, then a strategist approves it in the Ops Console ("วิจัยแบรนด์" tab)',
  invalid_stage_transition: 'the launch is not at the stage this needs',
};

async function run<T extends Record<string, unknown>>(
  work: () => Promise<T>,
): Promise<CallToolResult> {
  try {
    return result(await work());
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const known = error.reason === undefined ? undefined : CONFLICTS[error.reason];
      return refusal(known ?? 'this conflicts with the current state; read it again and retry');
    }
    if (
      error instanceof ApiError &&
      error.status === 404 &&
      error.reason === 'launch_project_not_found'
    ) {
      return refusal(
        'this brand has no launch project yet; save the intake with save_launch_intake (research does not need one)',
      );
    }
    return failure(error);
  }
}

/** The health guard's refusal, before the call; undefined when the text is fine. */
export function healthProblem(fields: Readonly<Record<string, string>>): string | undefined {
  const match = findHealthTerms(fields);
  return match.terms.length === 0
    ? undefined
    : `${match.fields.join(', ')} names a health condition (${match.terms.join(', ')}). ${HEALTH_REFRAME_HINT}`;
}

/** Why an intake would be refused, before the call; undefined when it would not. */
export function intakeProblem(intake: {
  readonly goals: readonly string[];
  readonly audiences: readonly {
    readonly audience: (typeof AUDIENCES)[number];
    readonly primaryConversion: (typeof LEAD_GOALS)[number];
    readonly description: string;
  }[];
}): string | undefined {
  const seen = new Set<string>();
  for (const row of intake.audiences) {
    if (seen.has(row.audience)) return `each audience once (${row.audience} is listed twice)`;
    seen.add(row.audience);
    const goals = GOALS_BY_AUDIENCE[row.audience];
    if (!goals.includes(row.primaryConversion)) {
      return `a ${row.audience} audience converts by ${goals.join(' or ')} (D14)`;
    }
  }
  return healthProblem({
    ...Object.fromEntries(intake.goals.map((goal, index) => [`goals[${String(index)}]`, goal])),
    ...Object.fromEntries(
      intake.audiences.map((row) => [`audiences.${row.audience}`, row.description]),
    ),
  });
}

export const passthrough = (value: Record<string, unknown>): Record<string, unknown> => ({
  ...value,
});

export function registerLaunchTools(server: McpServer, api: AgencyApi, token: string): void {
  server.registerTool(
    'get_launch_project',
    {
      title: 'Get the launch project',
      description:
        "Where the brand's website launch stands (ACTION_PLAN §8.15): the stage, the brief with its 28/90-day baseline, the history, the brand research it waits on or consumed (research.approved) and the MCP prompt for the work it waits on (next.prompt). Call this first in a launch conversation and follow next.prompt; with no prompt, a person acts next (approving the intake or starting the strategy in the Ops Console). Research is the brand's research program: use get_research_program for it.",
      inputSchema: { tenantId, brandId },
      annotations: READ_ONLY,
    },
    async ({ tenantId: tenant, brandId: brand }) =>
      run(async () => passthrough(await api.getLaunchProject(token, tenant, brand))),
  );

  server.registerTool(
    'save_launch_intake',
    {
      title: 'Save the launch brief',
      description: `Saves the launch intake brief as a new version (D14) and captures the analytics baseline (the last 28 and 90 days) with it; the first save creates the launch project. Research does not wait for it: the brand's research scope is saved with save_research_scope. 1–${String(MAX_GOALS)} business goals; one row per audience (b2c converts by line_add or booking_request, b2b by b2b_quote) with who they are, framed by situation, stress or rest, never by a health condition; the current site (https) or null; up to ${String(MAX_CONSTRAINTS)} constraints. Only at intake.`,
      inputSchema: { tenantId, brandId, ...briefFields },
      annotations: ADDS,
    },
    async ({ tenantId: tenant, brandId: brand, ...intake }) => {
      const problem = intakeProblem(intake);
      if (problem !== undefined) return refusal(problem);
      return run(async () => passthrough(await api.saveLaunchIntake(token, tenant, brand, intake)));
    },
  );
}
