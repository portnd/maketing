/**
 * Profile extraction jobs against real PostgreSQL (RLS, constraints, the one-pending index)
 * with a scripted extractor: no model calls.
 */
import type { Embedder } from '@agency-os/agent-runtime';
import { createDatabase, type Database } from '@agency-os/db';
import { AppError, err, ok, uuidV7Generator, type Result } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import {
  createBrandBrainService,
  type BrandBrainService,
} from '../src/application/brand-brain-service.js';
import { createProfileExtractionRunner } from '../src/application/profile-extraction-runner.js';
import {
  MAX_EXTRACT_CHARS,
  MAX_EXTRACT_DOCUMENTS,
  type ProfileExtractor,
  type ProfileExtractRequest,
  type ProfileExtractResult,
} from '../src/application/profile-extractor.js';
import type { BrandId } from '../src/domain/document.js';
import type { ProfileExtractionId } from '../src/domain/profile-extraction.js';
import { normalizeText } from '../src/domain/text.js';
import { createKyselyBrandBrainUnitOfWork } from '../src/infrastructure/kysely-brand-brain.js';
import { validProfile } from './fixtures.js';
import { admin, auditActions, doc, newTenant, outboxEvents, user, type Tenant } from './support.js';

const { appUrl } = inject('postgres');

class FakeExtractor implements ProfileExtractor {
  requests: ProfileExtractRequest[] = [];
  failWith: AppError | undefined;
  /** Runs while the model call is "in flight", to simulate concurrent changes. */
  during: (() => Promise<unknown>) | undefined;
  async extract(request: ProfileExtractRequest): Promise<Result<ProfileExtractResult, AppError>> {
    this.requests.push(request);
    await this.during?.();
    if (this.failWith) return err(this.failWith);
    return ok({
      profile: validProfile,
      callId: 'call-1',
      model: 'claude-opus-5-5',
      costMicros: 1n,
    });
  }
}

const unusedEmbedder: Embedder = {
  embed: () => Promise.reject(new Error('embedding is not part of extraction')),
};

describe('profile extraction (PostgreSQL)', () => {
  let db: Database;
  let service: BrandBrainService;
  let extractor: FakeExtractor;
  let runner: ReturnType<typeof createProfileExtractionRunner>;
  const clock = new ManualClock('2026-12-01T05:00:00.000Z');

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'profile-extraction-tests',
      maxConnections: 8,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
  });

  beforeEach(() => {
    const uow = createKyselyBrandBrainUnitOfWork(db, uuidV7Generator);
    service = createBrandBrainService({
      uow,
      embedder: unusedEmbedder,
      ids: uuidV7Generator,
      clock,
    });
    extractor = new FakeExtractor();
    runner = createProfileExtractionRunner({ uow, extractor, ids: uuidV7Generator, clock });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brandFor(tenant: Tenant, name = 'Hush Sound Studio'): Promise<BrandId> {
    const created = await service.createBrand({
      tenantId: tenant.tenantId,
      actor: user(tenant),
      name,
    });
    if (!created.ok) throw created.error;
    return created.value.id;
  }

  async function addDoc(tenant: Tenant, brandId: BrandId, text: string, title = 'Services') {
    const added = await service.addDocument({
      tenantId: tenant.tenantId,
      brandId,
      actor: user(tenant),
      document: doc({ title, text }),
    });
    if (!added.ok) throw added.error;
    return added.value.document;
  }

  async function request(tenant: Tenant, brandId: BrandId) {
    const result = await service.requestProfileExtraction({
      tenantId: tenant.tenantId,
      brandId,
      actor: user(tenant),
    });
    if (!result.ok) throw result.error;
    return result.value;
  }

  const jobRef = (tenant: Tenant, extractionId: ProfileExtractionId) => ({
    tenantId: tenant.tenantId,
    extractionId,
  });

  describe('requesting', () => {
    it('records a pending job, audits it and hands it to the worker', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const { extraction, created } = await request(tenant, brandId);
      expect(created).toBe(true);
      expect(extraction).toMatchObject({
        brandId,
        status: 'pending',
        requestedBy: { type: 'user', id: tenant.userId },
      });
      expect((await auditActions(tenant.tenantId)).at(-1)).toBe(
        'brand_profile.extraction_requested',
      );
      expect((await outboxEvents(tenant.tenantId)).at(-1)).toEqual({
        event_type: 'brand_profile.extraction_requested',
        payload: { extractionId: extraction.id, brandId },
      });
    });

    it('returns the pending job to a repeated request, without a second event', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const first = await request(tenant, brandId);
      const second = await request(tenant, brandId);
      expect(second).toEqual({ extraction: first.extraction, created: false });
      const requested = (await auditActions(tenant.tenantId)).filter(
        (action) => action === 'brand_profile.extraction_requested',
      );
      expect(requested).toHaveLength(1);
    });

    it('settles concurrent requests on one job', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const results = await Promise.all(Array.from({ length: 5 }, () => request(tenant, brandId)));
      expect(new Set(results.map((r) => r.extraction.id)).size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
    });

    it('starts a new job once the previous one has finished', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const first = await request(tenant, brandId);
      await runner.fail({ ...jobRef(tenant, first.extraction.id), reason: 'test' });
      const second = await request(tenant, brandId);
      expect(second.created).toBe(true);
      expect(second.extraction.id).not.toBe(first.extraction.id);
    });

    it('reads a job only through its own brand and tenant', async () => {
      const tenant = await newTenant();
      const other = await newTenant();
      const brandId = await brandFor(tenant);
      const otherBrand = await brandFor(tenant, 'Other');
      const { extraction } = await request(tenant, brandId);
      const read = (t: Tenant, brand: BrandId) =>
        service.getProfileExtraction({
          tenantId: t.tenantId,
          brandId: brand,
          extractionId: extraction.id,
        });
      expect(await read(tenant, brandId)).toEqual(ok(extraction));
      for (const result of [await read(tenant, otherBrand), await read(other, brandId)]) {
        expect(result.ok ? undefined : result.error.code).toBe('NOT_FOUND');
      }
    });

    it('refuses an unknown brand', async () => {
      const tenant = await newTenant();
      const result = await service.requestProfileExtraction({
        tenantId: tenant.tenantId,
        brandId: uuidV7Generator.next<'BrandId'>(),
        actor: user(tenant),
      });
      expect(result.ok ? undefined : result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('running', () => {
    it("drafts under the brand's business model and claim packs", async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant, 'Solar Co');
      await service.setBusinessModel({
        tenantId: tenant.tenantId,
        brandId,
        actor: user(tenant),
        businessModel: 'quote_project',
        claimPacks: ['financial_return'],
      });
      await addDoc(tenant, brandId, 'ติดตั้งโซลาร์ 5 kW สำรวจหน้างานฟรี', 'Services');
      const { extraction } = await request(tenant, brandId);
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('succeeded'));
      expect(extractor.requests[0]?.brand).toEqual({
        businessModel: 'quote_project',
        claimPacks: ['financial_return'],
      });
    });

    it('drafts a profile from every document, rebuilt in full from its chunks', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const long = Array.from(
        { length: 30 },
        (_, i) => `ย่อหน้า ${String(i)}: Private session ที่บ้าน 90 นาที ราคา 3,800 บาท สำหรับ 1–4 คน`,
      ).join('\n\n');
      const longDoc = await addDoc(tenant, brandId, long, 'Private Session');
      expect(longDoc.chunkCount).toBeGreaterThan(1);
      await addDoc(tenant, brandId, 'ยกเลิกภายใน 24 ชั่วโมง ไม่คืนมัดจำ', 'Policy');
      const { extraction } = await request(tenant, brandId);

      const result = await runner.run(jobRef(tenant, extraction.id));
      expect(result).toEqual(ok('succeeded'));
      expect(extractor.requests).toHaveLength(1);
      expect(extractor.requests[0]).toEqual({
        tenantId: tenant.tenantId,
        brandName: 'Hush Sound Studio',
        brand: { businessModel: null, claimPacks: [] },
        documents: [
          { kind: 'service_doc', title: 'Private Session', text: normalizeText(long) },
          { kind: 'service_doc', title: 'Policy', text: 'ยกเลิกภายใน 24 ชั่วโมง ไม่คืนมัดจำ' },
        ],
      });

      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value).toMatchObject({ status: 'succeeded', profileVersion: 1 });
      const draft = await service.getProfile({ tenantId: tenant.tenantId, brandId, version: 1 });
      expect(draft.ok && draft.value).toMatchObject({
        status: 'draft',
        profile: validProfile,
        createdBy: { type: 'agent', id: 'brand_brain.profile_extract' },
      });
      expect((await outboxEvents(tenant.tenantId)).at(-1)).toEqual({
        event_type: 'brand_profile.extraction_completed',
        payload: { extractionId: extraction.id, brandId, status: 'succeeded', version: 1 },
      });
      const drafted = await admin(async (client) => {
        const rows = await client.query<{ metadata: Record<string, unknown> }>(
          `SELECT metadata FROM core.audit_events WHERE tenant_id = $1 AND action = 'brand_profile.drafted'`,
          [tenant.tenantId],
        );
        return rows.rows[0]?.metadata;
      });
      expect(drafted).toEqual({
        brandId,
        version: 1,
        extractionId: extraction.id,
        model: 'claude-opus-5-5',
        callId: 'call-1',
      });
    });

    it('fails a brand without documents without calling the model', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const { extraction } = await request(tenant, brandId);
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('failed'));
      expect(extractor.requests).toHaveLength(0);
      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value).toMatchObject({
        status: 'failed',
        failureReason: 'no_documents',
      });
      expect((await auditActions(tenant.tenantId)).at(-1)).toBe('brand_profile.extraction_failed');
    });

    it.each([
      ['too many documents', MAX_EXTRACT_DOCUMENTS + 1, 0],
      ['too many characters', 1, MAX_EXTRACT_CHARS + 1],
    ])('fails a corpus with %s before loading any text', async (_label, documents, chars) => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      for (let i = 0; i < documents; i += 1) await addDoc(tenant, brandId, `Document ${String(i)}`);
      if (chars > 0) {
        await admin((client) =>
          client.query('UPDATE brand_brain.documents SET char_count = $1 WHERE brand_id = $2', [
            chars,
            brandId,
          ]),
        );
      }
      const { extraction } = await request(tenant, brandId);
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('failed'));
      expect(extractor.requests).toHaveLength(0);
      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value.failureReason).toBe('too_much_content');
    });

    it('accepts a corpus exactly at the limits', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      for (let i = 0; i < MAX_EXTRACT_DOCUMENTS; i += 1)
        await addDoc(tenant, brandId, `Document ${String(i)}`);
      const { extraction } = await request(tenant, brandId);
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('succeeded'));
      expect(extractor.requests[0]?.documents).toHaveLength(MAX_EXTRACT_DOCUMENTS);
    });

    it('leaves the job pending on a model error, for the worker to retry or fail', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      await addDoc(tenant, brandId, 'Sound bath at home.');
      const { extraction } = await request(tenant, brandId);
      extractor.failWith = new AppError('DEPENDENCY_UNAVAILABLE', 'overloaded');
      const result = await runner.run(jobRef(tenant, extraction.id));
      expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value.status).toBe('pending');
    });

    it('keeps the outcome of a job settled while the model was working', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      await addDoc(tenant, brandId, 'Sound bath at home.');
      const { extraction } = await request(tenant, brandId);
      extractor.during = () =>
        runner.fail({ ...jobRef(tenant, extraction.id), reason: 'cancelled' });
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('failed'));
      const versions = await service.listProfiles({ tenantId: tenant.tenantId, brandId });
      expect(versions.ok && versions.value).toEqual([]);
    });

    it('reports a finished job without running it again', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      await addDoc(tenant, brandId, 'Sound bath at home.');
      const { extraction } = await request(tenant, brandId);
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('succeeded'));
      expect(await runner.run(jobRef(tenant, extraction.id))).toEqual(ok('succeeded'));
      expect(extractor.requests).toHaveLength(1);
    });

    it('answers NOT_FOUND for an unknown job, also from another tenant', async () => {
      const tenant = await newTenant();
      const other = await newTenant();
      const brandId = await brandFor(tenant);
      const { extraction } = await request(tenant, brandId);
      for (const ref of [
        jobRef(tenant, uuidV7Generator.next<'ProfileExtractionId'>()),
        jobRef(other, extraction.id),
      ]) {
        const run = await runner.run(ref);
        expect(run.ok ? undefined : run.error.code).toBe('NOT_FOUND');
        const fail = await runner.fail({ ...ref, reason: 'x' });
        expect(fail.ok ? undefined : fail.error.code).toBe('NOT_FOUND');
      }
    });
  });

  describe('failing', () => {
    it('records the reason once and then reports the outcome', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const { extraction } = await request(tenant, brandId);
      const ref = jobRef(tenant, extraction.id);
      expect(
        await runner.fail({
          ...ref,
          reason: `  extraction_failed: BUDGET_EXCEEDED${' '.repeat(3)}`,
        }),
      ).toEqual(ok('failed'));
      expect(await runner.fail({ ...ref, reason: 'again' })).toEqual(ok('failed'));
      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value).toMatchObject({
        status: 'failed',
        failureReason: 'extraction_failed: BUDGET_EXCEEDED',
      });
      expect((await outboxEvents(tenant.tenantId)).at(-1)).toEqual({
        event_type: 'brand_profile.extraction_completed',
        payload: { extractionId: extraction.id, brandId, status: 'failed' },
      });
    });

    it('caps the reason length and requires one', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const { extraction } = await request(tenant, brandId);
      const ref = jobRef(tenant, extraction.id);
      const empty = await runner.fail({ ...ref, reason: '   ' });
      expect(empty.ok ? undefined : empty.error.details?.['field']).toBe('reason');
      expect(await runner.fail({ ...ref, reason: 'x'.repeat(600) })).toEqual(ok('failed'));
      const job = await service.getProfileExtraction({
        tenantId: tenant.tenantId,
        brandId,
        extractionId: extraction.id,
      });
      expect(job.ok && job.value.failureReason).toHaveLength(500);
    });
  });
});
