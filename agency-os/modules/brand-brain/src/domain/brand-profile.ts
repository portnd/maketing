import {
  AppError,
  err,
  ok,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { z } from 'zod';
import type { BrandId } from './document.js';

export type BrandProfileId = Id<'BrandProfileId'>;

const text = (max: number) => z.string().trim().min(1).max(max);

/**
 * The structured BrandProfile every agent reads (ACTION_PLAN §8.1). Vertical-agnostic: a
 * service business fills offers and service areas; guardrails hold the claims a brand must
 * never make (for wellness: no medical or cure claims, ACTION_PLAN §3.3). Strict objects, so
 * an agent cannot smuggle unreviewed fields into an approved profile.
 */
export const brandProfileSchema = z.strictObject({
  identity: z.strictObject({
    name: text(200),
    tagline: text(300).optional(),
    positioning: text(2_000),
    story: text(4_000).optional(),
  }),
  voice: z.strictObject({
    traits: z.array(text(60)).min(1).max(10),
    formality: z.enum(['casual', 'friendly', 'professional', 'formal']),
    preferredTerms: z.array(text(100)).max(50),
    avoidTerms: z.array(text(100)).max(50),
    languages: z
      .array(z.enum(['th', 'en']))
      .min(1)
      .max(2),
  }),
  offers: z
    .array(
      z.strictObject({
        name: text(200),
        audience: z.enum(['b2b', 'b2c', 'both']),
        description: text(2_000),
        price: z
          .strictObject({
            /** Integer minor units (satang for THB), never floating point. */
            amountMinor: z.int().nonnegative().max(1_000_000_000_000),
            currency: z.string().regex(/^[A-Z]{3}$/),
            unit: text(50),
          })
          .optional(),
      }),
    )
    .max(50),
  audiences: z.array(z.strictObject({ name: text(200), description: text(2_000) })).max(20),
  serviceAreas: z.array(text(200)).max(100),
  guardrails: z.strictObject({
    prohibitedClaims: z.array(text(300)).max(100),
    requiredDisclaimers: z.array(text(500)).max(20),
  }),
});

export type BrandProfile = z.output<typeof brandProfileSchema>;

export const PROFILE_STATUSES = ['draft', 'approved', 'superseded'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

export type ProfileAuthorType = 'user' | 'agent' | 'system';

export interface BrandProfileVersion {
  readonly id: BrandProfileId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly version: number;
  readonly status: ProfileStatus;
  readonly profile: BrandProfile;
  readonly createdBy: { readonly type: ProfileAuthorType; readonly id: string };
  /** Present on approved and superseded versions: a human signed this version off. */
  readonly approval?: { readonly by: UserId; readonly at: Date };
  readonly createdAt: Date;
}

/**
 * Validates an untrusted profile (from an agent or the API). Error details name the failing
 * paths but never echo the submitted values, which may contain client data.
 */
export function parseBrandProfile(input: unknown): Result<BrandProfile, AppError> {
  const parsed = brandProfileSchema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  return err(
    new AppError('VALIDATION_FAILED', 'Invalid brand profile', {
      details: {
        field: 'profile',
        issues: parsed.error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.map(String).join('.'),
          code: issue.code,
        })),
      },
    }),
  );
}

/** A human approves a draft. Only drafts can be approved, and only once. */
export function approveProfileVersion(
  draft: BrandProfileVersion,
  by: UserId,
  at: Date,
): Result<BrandProfileVersion, AppError> {
  if (draft.status !== 'draft') {
    return err(
      new AppError('CONFLICT', 'Only a draft brand profile can be approved', {
        details: { status: draft.status },
      }),
    );
  }
  return ok({ ...draft, status: 'approved', approval: { by, at } });
}

/** The previously approved version, replaced by a newer approval. */
export function supersedeProfileVersion(approved: BrandProfileVersion): BrandProfileVersion {
  if (approved.status !== 'approved') {
    throw new Error('Only the approved brand profile can be superseded');
  }
  return { ...approved, status: 'superseded' };
}
