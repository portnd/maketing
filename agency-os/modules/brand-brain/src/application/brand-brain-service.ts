import type { Embedder } from '@agency-os/agent-runtime';
import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  approveProfileVersion,
  parseBrandProfile,
  supersedeProfileVersion,
  type BrandProfileVersion,
} from '../domain/brand-profile.js';
import {
  prepareDocument,
  validateBrandName,
  type BrandDocumentId,
  type BrandId,
  type DocumentInput,
  type DocumentStatus,
} from '../domain/document.js';
import { normalizeText } from '../domain/text.js';
import type {
  Actor,
  BrandBrainTransaction,
  BrandBrainUnitOfWork,
  BrandRecord,
  DocumentRecord,
  SearchHit,
} from './ports.js';

export const MAX_QUERY_CHARS = 1_000;
export const DEFAULT_SEARCH_LIMIT = 8;
export const MAX_SEARCH_LIMIT = 20;
export const MAX_FAILURE_REASON_LENGTH = 500;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/** Profile history shown at once; brands rarely pass a handful of versions. */
export const MAX_PROFILE_VERSIONS_LISTED = 50;

/**
 * Why a document is erased. A closed list on purpose: a free-text reason could itself carry
 * personal data into the append-only audit log.
 */
export const ERASURE_REASONS = [
  'data_subject_request',
  'client_request',
  'retention_expired',
  'ingested_in_error',
] as const;
export type ErasureReason = (typeof ERASURE_REASONS)[number];

export const EMBED_PURPOSE = 'brand_brain.document_embed';
export const SEARCH_PURPOSE = 'brand_brain.search';

export interface BrandBrainServiceDependencies {
  readonly uow: BrandBrainUnitOfWork;
  readonly embedder: Embedder;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface CreateBrandCommand {
  readonly tenantId: TenantId;
  readonly actor: Actor;
  readonly name: string;
}

export interface AddDocumentCommand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly actor: Actor;
  readonly document: DocumentInput;
}

export interface DocumentRef {
  readonly tenantId: TenantId;
  readonly documentId: BrandDocumentId;
}

export interface SearchQuery {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly query: string;
  readonly limit?: number;
}

export interface SaveProfileDraftCommand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly actor: Actor;
  /** Untrusted: validated against the BrandProfile schema. */
  readonly profile: unknown;
}

export interface ApproveProfileCommand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly version: number;
  readonly approvedBy: UserId;
}

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface PageQuery {
  /** 1–MAX_PAGE_SIZE, default DEFAULT_PAGE_SIZE. */
  readonly limit?: number;
  /** The `nextAfter` of the previous page. */
  readonly after?: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** Present when more items follow; pass it back as `after`. */
  readonly nextAfter?: string;
}

export interface EraseDocumentCommand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly documentId: BrandDocumentId;
  readonly actor: Actor;
  readonly reason: ErasureReason;
}

export interface BrandBrainService {
  createBrand(command: CreateBrandCommand): Promise<Result<BrandRecord, AppError>>;
  /**
   * Stores a document and its chunks, then publishes `brand_document.added` so the worker
   * embeds it. Idempotent: the same content for the same brand returns the existing document.
   */
  addDocument(
    command: AddDocumentCommand,
  ): Promise<Result<{ readonly document: DocumentRecord; readonly created: boolean }, AppError>>;
  /** Called by the worker. Idempotent: an already embedded or failed document is left as is. */
  embedDocument(ref: DocumentRef): Promise<Result<DocumentStatus, AppError>>;
  /** Called by the worker when embedding cannot succeed. Idempotent. */
  failDocument(
    ref: DocumentRef & { readonly reason: string },
  ): Promise<Result<DocumentStatus, AppError>>;
  search(query: SearchQuery): Promise<Result<readonly SearchHit[], AppError>>;
  saveProfileDraft(
    command: SaveProfileDraftCommand,
  ): Promise<Result<BrandProfileVersion, AppError>>;
  /** A human approves a draft; the previously approved version becomes superseded. */
  approveProfile(command: ApproveProfileCommand): Promise<Result<BrandProfileVersion, AppError>>;
  getApprovedProfile(ref: BrandRef): Promise<Result<BrandProfileVersion, AppError>>;
  listBrands(
    query: { readonly tenantId: TenantId } & PageQuery,
  ): Promise<Result<Page<BrandRecord>, AppError>>;
  getBrand(ref: BrandRef): Promise<Result<BrandRecord, AppError>>;
  listDocuments(query: BrandRef & PageQuery): Promise<Result<Page<DocumentRecord>, AppError>>;
  /**
   * PDPA erasure: deletes the document with its chunks and embeddings, audited in the same
   * transaction. Derived data is not touched: re-extract the profile if it relied on the text.
   */
  eraseDocument(
    command: EraseDocumentCommand,
  ): Promise<Result<{ readonly documentId: BrandDocumentId }, AppError>>;
  listProfiles(ref: BrandRef): Promise<Result<readonly BrandProfileVersion[], AppError>>;
  getProfile(
    ref: BrandRef & { readonly version: number },
  ): Promise<Result<BrandProfileVersion, AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

function pageLimit(query: PageQuery): Result<number, AppError> {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    return err(invalid('limit', `limit must be 1–${String(MAX_PAGE_SIZE)}`));
  }
  return ok(limit);
}

/** Reads one row past the page to learn whether another page follows. */
async function readPage<T extends { readonly id: string }>(
  limit: number,
  after: string | undefined,
  read: (page: { readonly limit: number; readonly afterId?: string }) => Promise<T[]>,
): Promise<Page<T>> {
  const rows = await read({ limit: limit + 1, ...(after !== undefined && { afterId: after }) });
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return rows.length > limit && last !== undefined ? { items, nextAfter: last.id } : { items };
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, { details: { field } });
}

/** Audit metadata never includes titles or text: testimonials can name real people. */
const documentTarget = (document: DocumentRecord) => ({ type: 'brand_document', id: document.id });

export function createBrandBrainService(deps: BrandBrainServiceDependencies): BrandBrainService {
  async function recordDocumentChange(
    tx: BrandBrainTransaction,
    document: DocumentRecord,
    action: 'brand_document.embedded' | 'brand_document.failed',
    actor: Actor,
    now: Date,
  ): Promise<void> {
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor,
        action,
        target: documentTarget(document),
        metadata: { brandId: document.brandId, chunkCount: document.chunkCount },
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: 'brand_document',
        aggregateId: document.id,
        eventType: action,
        payload: { documentId: document.id, brandId: document.brandId },
        occurredAt: now,
      }),
    );
  }

  const worker: Actor = { type: 'system', id: 'brand_brain.worker' };

  return {
    createBrand: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const name = validateBrandName(command.name);
        if (!name.ok) return name;
        const now = deps.clock.now();
        const brand: BrandRecord = {
          id: deps.ids.next<'BrandId'>(),
          tenantId: command.tenantId,
          name: name.value,
          createdAt: now,
        };
        if ((await tx.store.insertBrand(brand)) === 'duplicate_name') {
          return err(new AppError('CONFLICT', 'A brand with this name already exists'));
        }
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'brand.created',
            target: { type: 'brand', id: brand.id },
          }),
        );
        return ok(brand);
      }),

    async addDocument(command) {
      // CPU-bound preparation (normalise, hash, chunk) happens before the transaction opens.
      const prepared = prepareDocument(command.document);
      if (!prepared.ok) return prepared;

      return deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        if (!(await tx.store.brandExists(command.brandId))) return err(notFound('Brand'));
        const existing = await tx.store.findDocumentByHash(
          command.brandId,
          prepared.value.contentSha256,
        );
        if (existing) return ok({ document: existing, created: false });

        const now = deps.clock.now();
        const { chunks, ...fields } = prepared.value;
        const document: DocumentRecord = {
          ...fields,
          id: deps.ids.next<'BrandDocumentId'>(),
          tenantId: command.tenantId,
          brandId: command.brandId,
          chunkCount: chunks.length,
          status: 'pending',
          createdAt: now,
        };
        await tx.store.insertDocument(
          document,
          chunks.map((content, ordinal) => ({ id: deps.ids.next<'ChunkId'>(), ordinal, content })),
        );
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'brand_document.added',
            target: documentTarget(document),
            metadata: {
              brandId: document.brandId,
              kind: document.kind,
              charCount: document.charCount,
              chunkCount: document.chunkCount,
            },
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'brand_document',
            aggregateId: document.id,
            eventType: 'brand_document.added',
            payload: { documentId: document.id, brandId: document.brandId },
            occurredAt: now,
          }),
        );
        return ok({ document, created: true });
      });
    },

    async embedDocument(ref) {
      // 1. Read what needs embedding (short transaction).
      const pending = await deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const document = await tx.store.findDocument(ref.documentId);
        if (!document) return err(notFound('Document'));
        if (document.status !== 'pending') return ok({ document, chunks: [] });
        return ok({ document, chunks: await tx.store.listChunksToEmbed(ref.documentId) });
      });
      if (!pending.ok) return pending;
      if (pending.value.document.status !== 'pending') return ok(pending.value.document.status);

      // 2. Call the provider with no transaction open (ENGINEERING_STANDARDS §4.4).
      const { chunks } = pending.value;
      if (chunks.length === 0) {
        // Chunks are written with their document in one transaction, so this is a bug.
        return err(new AppError('INTERNAL', 'Pending document has no chunks to embed'));
      }
      const embedded = await deps.embedder.embed({
        tenantId: ref.tenantId,
        purpose: EMBED_PURPOSE,
        inputType: 'document',
        texts: chunks.map((chunk) => chunk.content),
      });
      if (!embedded.ok) return embedded;
      const { model, vectors } = embedded.value;
      const embeddings = chunks.flatMap((chunk, index) => {
        const vector = vectors[index];
        return vector === undefined ? [] : [{ chunkId: chunk.id, vector }];
      });
      if (embeddings.length !== chunks.length || vectors.length !== chunks.length) {
        return err(
          new AppError('INTERNAL', 'Embedder returned a vector count that does not match'),
        );
      }

      // 3. Store the vectors, unless another run got there first.
      return deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const document = await tx.store.findDocument(ref.documentId, { forUpdate: true });
        if (!document) return err(notFound('Document'));
        if (document.status !== 'pending') return ok(document.status);
        const now = deps.clock.now();
        await tx.store.saveEmbeddings(ref.documentId, model, embeddings, now);
        await recordDocumentChange(tx, document, 'brand_document.embedded', worker, now);
        return ok('embedded' as const);
      });
    },

    failDocument: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const reason = ref.reason.trim().slice(0, MAX_FAILURE_REASON_LENGTH);
        if (reason.length === 0) return err(invalid('reason', 'A failure reason is required'));
        const document = await tx.store.findDocument(ref.documentId, { forUpdate: true });
        if (!document) return err(notFound('Document'));
        if (document.status !== 'pending') return ok(document.status);
        await tx.store.markDocumentFailed(ref.documentId, reason);
        await recordDocumentChange(tx, document, 'brand_document.failed', worker, deps.clock.now());
        return ok('failed' as const);
      }),

    async search(query) {
      const text = normalizeText(query.query);
      if (text.length === 0 || text.length > MAX_QUERY_CHARS) {
        return err(invalid('query', `query must be 1–${String(MAX_QUERY_CHARS)} characters`));
      }
      const limit = query.limit ?? DEFAULT_SEARCH_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
        return err(invalid('limit', `limit must be 1–${String(MAX_SEARCH_LIMIT)}`));
      }
      // Check the brand before spending on an embedding.
      const exists = await deps.uow.run({ tenantId: query.tenantId }, (tx) =>
        tx.store.brandExists(query.brandId),
      );
      if (!exists) return err(notFound('Brand'));

      const embedded = await deps.embedder.embed({
        tenantId: query.tenantId,
        purpose: SEARCH_PURPOSE,
        inputType: 'query',
        texts: [text],
      });
      if (!embedded.ok) return embedded;
      const [vector] = embedded.value.vectors;
      if (vector === undefined) {
        return err(new AppError('INTERNAL', 'Embedder returned no vector for the query'));
      }

      const hits = await deps.uow.run({ tenantId: query.tenantId }, (tx) =>
        tx.store.searchChunks(query.brandId, vector, limit),
      );
      return ok(hits);
    },

    saveProfileDraft: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const profile = parseBrandProfile(command.profile);
        if (!profile.ok) return profile;
        // Locking the brand serialises version numbering for this brand.
        if (!(await tx.store.lockBrand(command.brandId))) return err(notFound('Brand'));
        const now = deps.clock.now();
        const draft: BrandProfileVersion = {
          id: deps.ids.next<'BrandProfileId'>(),
          tenantId: command.tenantId,
          brandId: command.brandId,
          version: (await tx.store.latestProfileVersion(command.brandId)) + 1,
          status: 'draft',
          profile: profile.value,
          createdBy: command.actor,
          createdAt: now,
        };
        await tx.store.insertProfile(draft);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'brand_profile.drafted',
            target: { type: 'brand_profile', id: draft.id },
            metadata: { brandId: draft.brandId, version: draft.version },
          }),
        );
        return ok(draft);
      }),

    approveProfile: (command) =>
      deps.uow.run({ tenantId: command.tenantId, userId: command.approvedBy }, async (tx) => {
        if (!(await tx.store.lockBrand(command.brandId))) return err(notFound('Brand'));
        const draft = await tx.store.findProfile(
          command.brandId,
          { version: command.version },
          { forUpdate: true },
        );
        if (!draft) return err(notFound('Brand profile version'));
        const now = deps.clock.now();
        const approved = approveProfileVersion(draft, command.approvedBy, now);
        if (!approved.ok) return approved;

        const previous = await tx.store.findProfile(
          command.brandId,
          { status: 'approved' },
          { forUpdate: true },
        );
        if (previous) await tx.store.updateProfileStatus(supersedeProfileVersion(previous));
        await tx.store.updateProfileStatus(approved.value);

        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: { type: 'user', id: command.approvedBy },
            action: 'brand_profile.approved',
            target: { type: 'brand_profile', id: approved.value.id },
            metadata: {
              brandId: command.brandId,
              version: command.version,
              supersededVersion: previous?.version ?? null,
            },
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'brand',
            aggregateId: command.brandId,
            eventType: 'brand_profile.approved',
            payload: { brandId: command.brandId, version: command.version },
            occurredAt: now,
          }),
        );
        return ok(approved.value);
      }),

    getApprovedProfile: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const approved = await tx.store.findProfile(ref.brandId, { status: 'approved' });
        return approved ? ok(approved) : err(notFound('Approved brand profile'));
      }),

    async listBrands(query) {
      const limit = pageLimit(query);
      if (!limit.ok) return limit;
      return ok(
        await deps.uow.run({ tenantId: query.tenantId }, (tx) =>
          readPage(limit.value, query.after, (page) => tx.store.listBrands(page)),
        ),
      );
    },

    getBrand: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const brand = await tx.store.findBrand(ref.brandId);
        return brand ? ok(brand) : err(notFound('Brand'));
      }),

    async listDocuments(query) {
      const limit = pageLimit(query);
      if (!limit.ok) return limit;
      return deps.uow.run({ tenantId: query.tenantId }, async (tx) => {
        if (!(await tx.store.brandExists(query.brandId))) return err(notFound('Brand'));
        return ok(
          await readPage(limit.value, query.after, (page) =>
            tx.store.listDocuments(query.brandId, page),
          ),
        );
      });
    },

    eraseDocument: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        if (!ERASURE_REASONS.includes(command.reason)) {
          return err(invalid('reason', 'Unknown erasure reason'));
        }
        // The row lock waits for an embedding run that is storing vectors right now.
        const document = await tx.store.findDocument(command.documentId, { forUpdate: true });
        if (document?.brandId !== command.brandId) return err(notFound('Document'));
        await tx.store.deleteDocument(document.id);
        const now = deps.clock.now();
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'brand_document.erased',
            target: documentTarget(document),
            metadata: {
              brandId: document.brandId,
              reason: command.reason,
              chunkCount: document.chunkCount,
            },
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'brand_document',
            aggregateId: document.id,
            eventType: 'brand_document.erased',
            payload: { documentId: document.id, brandId: document.brandId },
            occurredAt: now,
          }),
        );
        return ok({ documentId: document.id });
      }),

    listProfiles: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        if (!(await tx.store.brandExists(ref.brandId))) return err(notFound('Brand'));
        return ok(await tx.store.listProfiles(ref.brandId, MAX_PROFILE_VERSIONS_LISTED));
      }),

    getProfile: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        if (!Number.isInteger(ref.version) || ref.version < 1) {
          return err(invalid('version', 'version must be a positive integer'));
        }
        const profile = await tx.store.findProfile(ref.brandId, { version: ref.version });
        return profile ? ok(profile) : err(notFound('Brand profile version'));
      }),
  };
}
