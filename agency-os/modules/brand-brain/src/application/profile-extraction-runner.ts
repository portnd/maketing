import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import {
  MAX_EXTRACTION_FAILURE_REASON_LENGTH,
  type ExtractionStatus,
  type ProfileExtraction,
  type ProfileExtractionId,
} from '../domain/profile-extraction.js';
import { joinChunks } from '../domain/text.js';
import { insertProfileDraft } from './brand-brain-service.js';
import type { Actor, BrandBrainTransaction, BrandBrainUnitOfWork } from './ports.js';
import {
  MAX_EXTRACT_CHARS,
  MAX_EXTRACT_DOCUMENTS,
  PROFILE_EXTRACT_PURPOSE,
  type ProfileExtractor,
} from './profile-extractor.js';

/**
 * Runs AI profile extraction jobs for the worker (ADR 0025): reads the brand's documents,
 * calls the extractor with no transaction open, then stores the draft and completes the job
 * atomically. A person approves the draft afterwards; nothing here approves anything.
 */

export interface ExtractionJobRef {
  readonly tenantId: TenantId;
  readonly extractionId: ProfileExtractionId;
}

/** A job that is no longer pending reports the status it already has (redelivery, retries). */
export interface ProfileExtractionRunner {
  /**
   * Errors are returned for the caller to classify (retry a provider outage, fail the job on a
   * budget stop); problems with the brand's corpus fail the job here and return `failed`.
   */
  run(ref: ExtractionJobRef): Promise<Result<ExtractionStatus, AppError>>;
  /** Marks a pending job failed with an error code. Idempotent. */
  fail(
    ref: ExtractionJobRef & { readonly reason: string },
  ): Promise<Result<ExtractionStatus, AppError>>;
}

const EXTRACTOR: Actor = { type: 'agent', id: PROFILE_EXTRACT_PURPOSE };

const notFound = () => new AppError('NOT_FOUND', 'Profile extraction not found');

export function createProfileExtractionRunner(deps: {
  readonly uow: BrandBrainUnitOfWork;
  readonly extractor: ProfileExtractor;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): ProfileExtractionRunner {
  async function failJob(
    tx: BrandBrainTransaction,
    extraction: ProfileExtraction,
    reason: string,
  ): Promise<void> {
    const now = deps.clock.now();
    await tx.store.failExtraction(extraction.id, reason, now);
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor: EXTRACTOR,
        action: 'brand_profile.extraction_failed',
        target: { type: 'profile_extraction', id: extraction.id },
        metadata: { brandId: extraction.brandId, reason },
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: 'profile_extraction',
        aggregateId: extraction.id,
        eventType: 'brand_profile.extraction_completed',
        payload: { extractionId: extraction.id, brandId: extraction.brandId, status: 'failed' },
        occurredAt: now,
      }),
    );
  }

  return {
    async run(ref) {
      // 1. Read the job and the corpus (short transaction). Sizes are checked from metadata
      //    before any text is loaded.
      const prepared = await deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const extraction = await tx.store.findExtraction(ref.extractionId, { forUpdate: true });
        if (!extraction) return err(notFound());
        if (extraction.status !== 'pending') return ok({ done: extraction.status } as const);
        const brand = await tx.store.findBrand(extraction.brandId);
        if (!brand) throw new Error('Extraction references a missing brand');
        const totals = await tx.store.documentTotals(extraction.brandId);
        const problem =
          totals.documents === 0
            ? 'no_documents'
            : totals.documents > MAX_EXTRACT_DOCUMENTS || totals.chars > MAX_EXTRACT_CHARS
              ? 'too_much_content'
              : undefined;
        if (problem !== undefined) {
          await failJob(tx, extraction, problem);
          return ok({ done: 'failed' } as const);
        }
        const sources = await tx.store.listDocumentSources(extraction.brandId);
        return ok({
          extraction,
          brandName: brand.name,
          brand: { businessModel: brand.businessModel, claimPacks: brand.claimPacks },
          documents: sources.map((source) => ({
            kind: source.kind,
            title: source.title,
            text: joinChunks(source.chunks),
          })),
        });
      });
      if (!prepared.ok) return prepared;
      if ('done' in prepared.value) return ok(prepared.value.done);
      const { extraction, brandName, brand, documents } = prepared.value;

      // 2. The long model call, with no transaction open (ENGINEERING_STANDARDS §4.4).
      const extracted = await deps.extractor.extract({
        tenantId: ref.tenantId,
        brandName,
        documents,
        brand,
      });
      if (!extracted.ok) return extracted;

      // 3. Store the draft and complete the job together, unless the job settled meanwhile.
      return deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const current = await tx.store.findExtraction(ref.extractionId, { forUpdate: true });
        if (!current) return err(notFound());
        if (current.status !== 'pending') return ok(current.status);
        const draft = await insertProfileDraft(tx, deps, {
          tenantId: ref.tenantId,
          brandId: extraction.brandId,
          actor: EXTRACTOR,
          profile: extracted.value.profile,
          auditMetadata: {
            extractionId: extraction.id,
            model: extracted.value.model,
            callId: extracted.value.callId,
          },
        });
        if (!draft) throw new Error('Extraction references a missing brand');
        const now = deps.clock.now();
        await tx.store.completeExtraction(extraction.id, draft.version, now);
        expectOk(
          await tx.effects.publish({
            aggregateType: 'profile_extraction',
            aggregateId: extraction.id,
            eventType: 'brand_profile.extraction_completed',
            payload: {
              extractionId: extraction.id,
              brandId: extraction.brandId,
              status: 'succeeded',
              version: draft.version,
            },
            occurredAt: now,
          }),
        );
        return ok('succeeded' as const);
      });
    },

    fail: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const reason = ref.reason.trim().slice(0, MAX_EXTRACTION_FAILURE_REASON_LENGTH);
        if (reason.length === 0) {
          return err(
            new AppError('VALIDATION_FAILED', 'A failure reason is required', {
              details: { field: 'reason' },
            }),
          );
        }
        const extraction = await tx.store.findExtraction(ref.extractionId, { forUpdate: true });
        if (!extraction) return err(notFound());
        if (extraction.status !== 'pending') return ok(extraction.status);
        await failJob(tx, extraction, reason);
        return ok('failed' as const);
      }),
  };
}
