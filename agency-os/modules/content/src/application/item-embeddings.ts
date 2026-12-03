import type { Embedder } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Clock, type Result, type TenantId } from '@agency-os/kernel';
import type { ContentItemId } from '../domain/content-item.js';
import { embeddingSource, type EmbeddingSource } from '../domain/embedding-source.js';
import type { ContentUnitOfWork, EmbeddingSourceRow } from './ports.js';

/**
 * Embeds published items so growth can retrieve the brand's winning examples (ADR 0041 §2,
 * ADR 0043). Runs in the worker: on `content.published`, and as a daily back-fill for items
 * published before this existed or while no embedding key was configured.
 *
 * The provider is called with no transaction open (ENGINEERING_STANDARDS §4.4); every call goes
 * through the agent runtime's embedder, so it is budget-checked and written to the cost ledger.
 * Idempotent per item and text version (the sha256 of the embedded text).
 */
export const ITEM_EMBED_PURPOSE = 'content.item_embed';
/** Items one back-fill run embeds per tenant at most. */
export const MAX_PENDING_BATCH = 50;
export const MAX_FAILURE_REASON_CHARS = 500;

/**
 * Failures that say nothing about the item: the provider, the key or the budget. A back-fill
 * stops at the first one (nothing is marked failed) and the next run tries again.
 */
export const STOP_CODES: readonly AppError['code'][] = [
  'CONFIG_INVALID',
  'BUDGET_EXCEEDED',
  'DEPENDENCY_UNAVAILABLE',
  'RATE_LIMITED',
  'MODEL_OUTPUT_INVALID',
];

export type EmbedOutcome = 'embedded' | 'unchanged' | 'not_published';
export type FailOutcome = 'failed' | 'embedded' | 'not_published';

export interface ItemEmbeddingRef {
  readonly tenantId: TenantId;
  readonly itemId: ContentItemId;
}

export interface PendingOutcome {
  readonly embedded: number;
  readonly failed: number;
  /** Why the run stopped early, when it did. */
  readonly stopped?: AppError['code'];
}

export interface ItemEmbeddingService {
  /** Embeds a published item, unless its current text already has a vector. */
  embedItem(ref: ItemEmbeddingRef): Promise<Result<EmbedOutcome, AppError>>;
  /** Records why an item could not be embedded; a vector of its current text is kept. */
  failItem(
    ref: ItemEmbeddingRef & { readonly reason: string },
  ): Promise<Result<FailOutcome, AppError>>;
  /** Embeds up to `limit` published items of the tenant that have no vector yet. */
  embedPending(tenantId: TenantId, limit: number): Promise<Result<PendingOutcome, AppError>>;
}

export interface ItemEmbeddingDependencies {
  readonly uow: ContentUnitOfWork;
  readonly embedder: Embedder;
  /** Replaces personal identifiers (Brand Brain's rules) before text leaves for the provider. */
  readonly redact: (text: string) => string;
  readonly clock: Clock;
}

const notFound = () => new AppError('NOT_FOUND', 'Content item not found');

export function createItemEmbeddingService(deps: ItemEmbeddingDependencies): ItemEmbeddingService {
  const sourceOf = (row: EmbeddingSourceRow): EmbeddingSource => embeddingSource(row, deps.redact);

  async function embedItem(ref: ItemEmbeddingRef): Promise<Result<EmbedOutcome, AppError>> {
    // 1. Read the text (short transaction); skip what is not published or already embedded.
    const pending = await deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
      const row = await tx.embeddings.source(ref.itemId, false);
      if (row === undefined) return err(notFound());
      if (row.status !== 'published') return ok('not_published' as const);
      const source = sourceOf(row);
      const stored = await tx.embeddings.find(ref.itemId);
      if (stored?.status === 'embedded' && stored.sourceSha256 === source.sha256) {
        return ok('unchanged' as const);
      }
      return ok(source);
    });
    if (!pending.ok) return pending;
    if (typeof pending.value === 'string') return ok(pending.value);
    const source = pending.value;

    // 2. Call the provider with no transaction open.
    const embedded = await deps.embedder.embed({
      tenantId: ref.tenantId,
      purpose: ITEM_EMBED_PURPOSE,
      inputType: 'document',
      texts: [source.text],
    });
    if (!embedded.ok) return embedded;
    const [vector] = embedded.value.vectors;
    if (vector === undefined || embedded.value.vectors.length !== 1) {
      return err(new AppError('INTERNAL', 'Embedder returned a vector count that does not match'));
    }

    // 3. Store it, unless the item left publication or another run stored this text first.
    return deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
      const row = await tx.embeddings.source(ref.itemId, true);
      if (row === undefined) return err(notFound());
      if (row.status !== 'published') return ok('not_published' as const);
      const stored = await tx.embeddings.find(ref.itemId);
      if (stored?.status === 'embedded' && stored.sourceSha256 === source.sha256) {
        return ok('unchanged' as const);
      }
      await tx.embeddings.saveEmbedded(ref.itemId, {
        sourceSha256: source.sha256,
        model: embedded.value.model,
        vector,
        at: deps.clock.now(),
      });
      return ok('embedded' as const);
    });
  }

  async function failItem(
    ref: ItemEmbeddingRef & { readonly reason: string },
  ): Promise<Result<FailOutcome, AppError>> {
    const reason = ref.reason.trim().slice(0, MAX_FAILURE_REASON_CHARS);
    if (reason === '') {
      return err(
        new AppError('VALIDATION_FAILED', 'A failure reason is required', {
          details: { field: 'reason' },
        }),
      );
    }
    return deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
      const row = await tx.embeddings.source(ref.itemId, true);
      if (row === undefined) return err(notFound());
      if (row.status !== 'published') return ok('not_published' as const);
      const source = sourceOf(row);
      const stored = await tx.embeddings.find(ref.itemId);
      if (stored?.status === 'embedded' && stored.sourceSha256 === source.sha256) {
        return ok('embedded' as const);
      }
      await tx.embeddings.saveFailed(ref.itemId, source.sha256, reason);
      return ok('failed' as const);
    });
  }

  return {
    embedItem,
    failItem,
    async embedPending(tenantId, limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PENDING_BATCH) {
        return err(
          new AppError('VALIDATION_FAILED', `limit must be 1–${String(MAX_PENDING_BATCH)}`, {
            details: { field: 'limit' },
          }),
        );
      }
      const ids = await deps.uow.run({ tenantId }, (tx) => tx.embeddings.pending(limit));
      let embedded = 0;
      let failed = 0;
      for (const itemId of ids) {
        const result = await embedItem({ tenantId, itemId });
        if (result.ok) {
          if (result.value === 'embedded') embedded += 1;
          continue;
        }
        const code = result.error.code;
        if (STOP_CODES.includes(code)) return ok({ embedded, failed, stopped: code });
        // Gone meanwhile: nothing to embed or record.
        if (code === 'NOT_FOUND') continue;
        const marked = await failItem({ tenantId, itemId, reason: `embedding_failed: ${code}` });
        if (marked.ok && marked.value === 'failed') failed += 1;
      }
      return ok({ embedded, failed });
    },
  };
}
