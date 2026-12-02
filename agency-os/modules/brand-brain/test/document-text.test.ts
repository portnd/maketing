/**
 * Reading a document's stored text in chunk pages (for AI clients over MCP), against real
 * PostgreSQL 17: ordering, keyset paging, RLS and the audit trail every read leaves.
 */
import type { Embedder } from '@agency-os/agent-runtime';
import { verifyAuditChain } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import {
  createBrandBrainService,
  DEFAULT_TEXT_CHUNKS,
  MAX_TEXT_CHUNKS,
  MAX_TEXT_FROM_CHUNK,
  type BrandBrainService,
  type ReadDocumentTextQuery,
} from '../src/application/brand-brain-service.js';
import type { BrandBrainUnitOfWork } from '../src/application/ports.js';
import type { BrandDocumentId, BrandId, DocumentInput } from '../src/domain/document.js';
import { createKyselyBrandBrainUnitOfWork } from '../src/infrastructure/kysely-brand-brain.js';
import { admin, auditActions, doc, newTenant, user, type Tenant } from './support.js';

const { appUrl } = inject('postgres');

const unusedEmbedder: Embedder = {
  embed: () => Promise.reject(new Error('embedding is not part of reading text')),
};

/** Paragraphs of ~1,400 characters: the chunker (1,500 max) gives each its own chunk. */
const longText = (paragraphs: number) =>
  Array.from({ length: paragraphs }, (_, index) =>
    `ส่วนที่ ${String(index)} `.concat('เสียงบำบัด '.repeat(127)).trim(),
  ).join('\n\n');

/** The stored chunks, read as admin (bypassing RLS) to compare against. */
const storedChunks = (documentId: string) =>
  admin(async (client) => {
    const result = await client.query<{ ordinal: number; content: string }>(
      `SELECT ordinal::int AS ordinal, content FROM brand_brain.document_chunks
        WHERE document_id = $1 ORDER BY ordinal`,
      [documentId],
    );
    return result.rows;
  });

const textReads = (tenant: Tenant) =>
  admin(async (client) => {
    const result = await client.query<{
      actor_type: string;
      actor_id: string;
      target_type: string;
      target_id: string;
      metadata: unknown;
    }>(
      `SELECT actor_type, actor_id, target_type, target_id, metadata FROM core.audit_events
        WHERE tenant_id = $1 AND action = 'brand_document.text_read' ORDER BY seq`,
      [tenant.tenantId],
    );
    return result.rows;
  });

describe('document text (PostgreSQL)', () => {
  let db: Database;
  let uow: BrandBrainUnitOfWork;
  let service: BrandBrainService;
  const clock = new ManualClock('2026-12-02T03:00:00.000Z');

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'brand-brain-text-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
  });

  beforeEach(() => {
    uow = createKyselyBrandBrainUnitOfWork(db, uuidV7Generator);
    service = createBrandBrainService({
      uow,
      embedder: unusedEmbedder,
      ids: uuidV7Generator,
      clock,
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brandFor(tenant: Tenant, name = 'Sound Studio'): Promise<BrandId> {
    const created = await service.createBrand({
      tenantId: tenant.tenantId,
      actor: user(tenant),
      name,
    });
    if (!created.ok) throw created.error;
    return created.value.id;
  }

  async function addDoc(tenant: Tenant, brandId: BrandId, input: DocumentInput = doc()) {
    const added = await service.addDocument({
      tenantId: tenant.tenantId,
      brandId,
      actor: user(tenant),
      document: input,
    });
    if (!added.ok) throw added.error;
    return added.value.document;
  }

  const read = (
    tenant: Tenant,
    brandId: BrandId,
    documentId: BrandDocumentId,
    window: Pick<ReadDocumentTextQuery, 'fromChunk' | 'maxChunks'> = {},
  ) =>
    service.readDocumentText({
      tenantId: tenant.tenantId,
      brandId,
      documentId,
      actor: user(tenant),
      ...window,
    });

  describe('service', () => {
    it('returns the document text in chunk order with its metadata', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(
        tenant,
        brandId,
        doc({
          kind: 'faq',
          title: 'คำถามที่พบบ่อย',
          sourceUri: 'https://sonora.example/faq',
          text: longText(3),
        }),
      );
      expect(document.chunkCount).toBe(3);

      const result = await read(tenant, brandId, document.id);
      expect(result).toEqual({
        ok: true,
        value: {
          documentId: document.id,
          kind: 'faq',
          title: 'คำถามที่พบบ่อย',
          sourceUri: 'https://sonora.example/faq',
          totalChunks: 3,
          chunks: await storedChunks(document.id),
        },
      });
    });

    it('omits sourceUri when the document has none', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId);
      const result = await read(tenant, brandId, document.id);
      expect(result.ok && result.value).toEqual({
        documentId: document.id,
        kind: 'service_doc',
        title: 'Services',
        totalChunks: 1,
        chunks: [{ ordinal: 0, content: 'Sound bath for your team.' }],
      });
    });

    it('pages with nextChunk until the last chunk, without gaps or repeats', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId, doc({ text: longText(5) }));
      expect(document.chunkCount).toBe(5);

      const pages: { ordinals: number[]; nextChunk: number | undefined }[] = [];
      let fromChunk: number | undefined = 0;
      while (fromChunk !== undefined) {
        const result = await read(tenant, brandId, document.id, { fromChunk, maxChunks: 2 });
        if (!result.ok) throw result.error;
        pages.push({
          ordinals: result.value.chunks.map((chunk) => chunk.ordinal),
          nextChunk: result.value.nextChunk,
        });
        expect(result.value.totalChunks).toBe(5);
        fromChunk = result.value.nextChunk;
      }
      expect(pages).toEqual([
        { ordinals: [0, 1], nextChunk: 2 },
        { ordinals: [2, 3], nextChunk: 4 },
        { ordinals: [4], nextChunk: undefined },
      ]);
    });

    it('omits nextChunk when the page ends exactly at the last chunk', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId, doc({ text: longText(4) }));
      const result = await read(tenant, brandId, document.id, { fromChunk: 2, maxChunks: 2 });
      expect(result.ok && result.value.chunks.map((chunk) => chunk.ordinal)).toEqual([2, 3]);
      expect(result.ok && 'nextChunk' in result.value).toBe(false);
    });

    it('returns no chunks and no nextChunk past the end, and still audits the read', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId);
      const result = await read(tenant, brandId, document.id, { fromChunk: 7 });
      expect(result.ok && result.value).toEqual({
        documentId: document.id,
        kind: 'service_doc',
        title: 'Services',
        totalChunks: 1,
        chunks: [],
      });
      expect((await textReads(tenant)).map((row) => row.metadata)).toEqual([
        { brandId, fromChunk: 7, chunks: 0 },
      ]);
    });

    it('defaults to DEFAULT_TEXT_CHUNKS from the first chunk and accepts MAX_TEXT_CHUNKS', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(
        tenant,
        brandId,
        doc({ text: longText(DEFAULT_TEXT_CHUNKS + 1) }),
      );
      expect(document.chunkCount).toBe(DEFAULT_TEXT_CHUNKS + 1);

      const first = await read(tenant, brandId, document.id);
      expect(first.ok && first.value.chunks).toHaveLength(DEFAULT_TEXT_CHUNKS);
      expect(first.ok && first.value.chunks[0]?.ordinal).toBe(0);
      expect(first.ok && first.value.nextChunk).toBe(DEFAULT_TEXT_CHUNKS);

      const all = await read(tenant, brandId, document.id, { maxChunks: MAX_TEXT_CHUNKS });
      expect(all.ok && all.value.chunks).toHaveLength(DEFAULT_TEXT_CHUNKS + 1);
      expect(all.ok && 'nextChunk' in all.value).toBe(false);
    });

    it('audits every read as the caller, with the window but never the text or title', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(
        tenant,
        brandId,
        doc({ kind: 'testimonial', title: 'คุณ ก.', text: longText(3) }),
      );
      await read(tenant, brandId, document.id, { maxChunks: 2 });
      await read(tenant, brandId, document.id, { fromChunk: 2, maxChunks: 2 });

      expect((await auditActions(tenant.tenantId)).slice(-2)).toEqual([
        'brand_document.text_read',
        'brand_document.text_read',
      ]);
      const reads = await textReads(tenant);
      expect(reads).toEqual([
        {
          actor_type: 'user',
          actor_id: tenant.userId,
          target_type: 'brand_document',
          target_id: document.id,
          metadata: { brandId, fromChunk: 0, chunks: 2 },
        },
        {
          actor_type: 'user',
          actor_id: tenant.userId,
          target_type: 'brand_document',
          target_id: document.id,
          metadata: { brandId, fromChunk: 2, chunks: 1 },
        },
      ]);
      expect(JSON.stringify(reads)).not.toMatch(/เสียงบำบัด|คุณ ก/);
      const chain = await withAccessScope(db, { tenantId: tenant.tenantId }, (trx) =>
        verifyAuditChain(trx, tenant.tenantId),
      );
      expect(chain.ok).toBe(true);
    });

    it('answers NOT_FOUND for another brand, another tenant or an erased document, unaudited', async () => {
      const tenant = await newTenant();
      const other = await newTenant();
      const brandId = await brandFor(tenant);
      const otherBrand = await brandFor(tenant, 'Other');
      const document = await addDoc(tenant, brandId);

      const wrongBrand = await read(tenant, otherBrand, document.id);
      expect(wrongBrand.ok ? undefined : wrongBrand.error.code).toBe('NOT_FOUND');
      const foreign = await read(other, brandId, document.id);
      expect(foreign.ok ? undefined : foreign.error.code).toBe('NOT_FOUND');

      const erased = await service.eraseDocument({
        tenantId: tenant.tenantId,
        brandId,
        documentId: document.id,
        actor: user(tenant),
        reason: 'client_request',
      });
      expect(erased.ok).toBe(true);
      const gone = await read(tenant, brandId, document.id);
      expect(gone.ok ? undefined : gone.error.code).toBe('NOT_FOUND');

      expect(await textReads(tenant)).toEqual([]);
      expect(await textReads(other)).toEqual([]);
    });

    it.each([
      ['fromChunk', { fromChunk: -1 }],
      ['fromChunk', { fromChunk: 1.5 }],
      ['fromChunk', { fromChunk: MAX_TEXT_FROM_CHUNK + 1 }],
      ['fromChunk', { fromChunk: Number.NaN }],
      ['maxChunks', { maxChunks: 0 }],
      ['maxChunks', { maxChunks: MAX_TEXT_CHUNKS + 1 }],
      ['maxChunks', { maxChunks: 2.5 }],
    ])('rejects an out-of-bounds %s %j before touching the database', async (field, window) => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId);
      const result = await read(tenant, brandId, document.id, window);
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { field },
      });
      expect(await textReads(tenant)).toEqual([]);
    });

    it('accepts the largest fromChunk', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId);
      const result = await read(tenant, brandId, document.id, { fromChunk: MAX_TEXT_FROM_CHUNK });
      expect(result.ok && result.value.chunks).toEqual([]);
    });
  });

  describe('store', () => {
    it('lists chunks from an ordinal in reading order, at most limit', async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const document = await addDoc(tenant, brandId, doc({ text: longText(4) }));
      const stored = await storedChunks(document.id);

      const page = await uow.run({ tenantId: tenant.tenantId }, (tx) =>
        tx.store.listDocumentChunks(document.id, 1, 2),
      );
      expect(page).toEqual(stored.slice(1, 3));
      const rest = await uow.run({ tenantId: tenant.tenantId }, (tx) =>
        tx.store.listDocumentChunks(document.id, 3, 10),
      );
      expect(rest).toEqual(stored.slice(3));
      const none = await uow.run({ tenantId: tenant.tenantId }, (tx) =>
        tx.store.listDocumentChunks(document.id, 4, 10),
      );
      expect(none).toEqual([]);
    });

    it("never returns another document's chunks", async () => {
      const tenant = await newTenant();
      const brandId = await brandFor(tenant);
      const first = await addDoc(tenant, brandId, doc({ text: 'First document' }));
      await addDoc(tenant, brandId, doc({ text: 'Second document' }));
      const chunks = await uow.run({ tenantId: tenant.tenantId }, (tx) =>
        tx.store.listDocumentChunks(first.id, 0, 10),
      );
      expect(chunks).toEqual([{ ordinal: 0, content: 'First document' }]);
    });

    it("cannot read another tenant's chunks, even with the document id (RLS)", async () => {
      const owner = await newTenant();
      const outsider = await newTenant();
      const brandId = await brandFor(owner);
      const document = await addDoc(owner, brandId, doc({ text: longText(2) }));
      expect(await storedChunks(document.id)).toHaveLength(2);

      const leaked = await uow.run({ tenantId: outsider.tenantId }, (tx) =>
        tx.store.listDocumentChunks(document.id, 0, 50),
      );
      expect(leaked).toEqual([]);
    });
  });
});
