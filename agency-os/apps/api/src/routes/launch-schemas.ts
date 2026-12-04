import {
  LAUNCH_STAGES,
  LEGACY_GATES,
  OPEN_STAGES,
  PROGRAM_STAGES,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  STAGE_ACTIONS,
} from '@agency-os/web/contract';
import { z } from 'zod';
import { actor, instant, scopeBody, scopeDto } from './research-schemas.js';

/**
 * Request and response schemas of the launch routes (ADR 0044 as amended by ADR 0047): the launch
 * project, its brief and stage history, and the brand research it consumes. The DTO types the
 * port and the adapter use are derived from them.
 */

/** The launch brief has the research scope's fields (D14). */
export const briefDto = scopeDto;
export type BriefDto = z.output<typeof briefDto>;

export const projectDto = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  stage: z.enum(OPEN_STAGES),
  briefVersion: z.number().int(),
  approvedBriefVersion: z.number().int().nullable(),
  researchProgramId: z.uuid().nullable(),
  researchDossierVersion: z.number().int().nullable(),
  createdBy: actor,
  createdAt: instant,
  updatedAt: instant,
});

export const projectViewDto = z.object({
  project: projectDto,
  brief: briefDto.nullable(),
  history: z.array(
    z.object({
      id: z.uuid(),
      from: z.enum(OPEN_STAGES).nullable(),
      to: z.enum(OPEN_STAGES),
      action: z.enum(STAGE_ACTIONS),
      gate: z.enum(LEGACY_GATES).nullable(),
      approvalId: z.uuid().nullable(),
      reason: z.enum(REOPEN_REASONS).nullable(),
      note: z.string().nullable(),
      actor,
      occurredAt: instant,
    }),
  ),
  research: z.object({
    programId: z.uuid().nullable(),
    stage: z.enum(PROGRAM_STAGES).nullable(),
    approvedDossierVersion: z.number().int().nullable(),
    approved: z.boolean(),
  }),
  next: z.object({
    stage: z.enum(LAUNCH_STAGES).nullable(),
    locked: z.boolean(),
    prompt: z.string().nullable(),
    waitingOn: z.enum(['research_approval']).nullable(),
  }),
});
export type ProjectViewDto = z.output<typeof projectViewDto>;

export const intakeBody = scopeBody;
export type IntakeBody = z.output<typeof intakeBody>;

export const reopenBody = z.strictObject({
  to: z.enum(REOPEN_TARGETS),
  reason: z.enum(REOPEN_REASONS),
  note: z.string().max(1_000).optional(),
});

export type ReopenBody = z.output<typeof reopenBody>;
