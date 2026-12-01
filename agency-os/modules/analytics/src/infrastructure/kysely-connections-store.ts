import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, err, ok, type IdGenerator, type TenantId } from '@agency-os/kernel';
import { storeCredential, type VaultPublicKey } from '@agency-os/vault';
import { sql } from 'kysely';
import type {
  Actor,
  ConnectionsStore,
  ConnectionView,
} from '../application/connections-service.js';
import type { BrandId, ConnectionId, ConnectionStatus, Provider } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';

const COLUMNS = [
  'id',
  'brand_id',
  'provider',
  'external_account',
  'status',
  sql<string>`history_start::text`.as('history_start'),
  sql<string | null>`synced_through::text`.as('synced_through'),
  'last_synced_at',
  'last_error',
  'created_at',
] as const;

interface Row {
  id: string;
  brand_id: string;
  provider: string;
  external_account: string;
  status: string;
  history_start: string;
  synced_through: string | null;
  last_synced_at: Date | null;
  last_error: string | null;
  created_at: Date;
}

function toView(row: Row): ConnectionView {
  return {
    id: row.id as ConnectionId,
    brandId: row.brand_id as BrandId,
    provider: row.provider as Provider,
    externalAccount: row.external_account,
    status: row.status as ConnectionStatus,
    historyStart: row.history_start as LocalDate,
    syncedThrough: row.synced_through as LocalDate | null,
    lastSyncedAt: row.last_synced_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

async function audit(
  trx: ScopedTransaction,
  event: Parameters<typeof appendAuditEvent>[1],
  ids: IdGenerator,
): Promise<void> {
  const recorded = await appendAuditEvent(trx, event, ids);
  if (!recorded.ok) throw recorded.error;
}

/** Connections in PostgreSQL (agency_app, tenant scope); audit in the same transaction. */
export function createConnectionsStore(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly now: () => Date;
  /** The vault's active public key: needed only to connect sources with a token (Meta). */
  readonly vaultKey?: VaultPublicKey;
}): ConnectionsStore {
  const scoped = <T>(tenantId: TenantId, fn: Parameters<typeof withAccessScope<T>>[2]) =>
    withAccessScope(deps.db, { tenantId }, fn);

  const auditEvent = (
    tenantId: TenantId,
    actor: Actor,
    action: string,
    id: string,
    metadata: Record<string, string>,
  ) => ({
    tenantId,
    occurredAt: deps.now(),
    actor,
    action,
    target: { type: 'analytics_connection', id },
    metadata,
  });

  return {
    async list(ref) {
      const rows = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select(COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .orderBy('id')
          .execute(),
      );
      return rows.map(toView);
    },

    async get(ref) {
      const row = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select(COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('id', '=', ref.connectionId)
          .executeTakeFirst(),
      );
      return row === undefined ? undefined : toView(row);
    },

    async create(input) {
      const id = deps.ids.next<'ConnectionId'>();
      try {
        const row = await scoped(input.tenantId, async (trx) => {
          let credentialId: string | null = null;
          if (input.credential !== undefined) {
            if (deps.vaultKey === undefined) {
              throw new AppError('CONFIG_INVALID', 'The vault public key is not configured');
            }
            const stored = await storeCredential(
              trx,
              {
                tenantId: input.tenantId,
                provider: input.provider,
                purpose: 'read',
                label: input.credential.label,
                secret: input.credential.secret,
                createdBy: input.actor,
              },
              { ids: deps.ids, clock: { now: deps.now }, key: deps.vaultKey },
            );
            if (!stored.ok) throw stored.error;
            credentialId = stored.value;
          }
          const created = await trx
            .insertInto('analytics.connections')
            .values({
              id,
              tenant_id: input.tenantId,
              brand_id: input.brandId,
              provider: input.provider,
              external_account: input.externalAccount,
              history_start: input.historyStart,
              credential_id: credentialId,
            })
            .returning(COLUMNS)
            .executeTakeFirstOrThrow();
          await audit(
            trx,
            auditEvent(input.tenantId, input.actor, 'analytics.connection_created', id, {
              provider: input.provider,
              brand_id: input.brandId,
            }),
            deps.ids,
          );
          return created;
        });
        return ok(toView(row));
      } catch (error) {
        const state = sqlState(error);
        if (state === '23505') {
          return err(new AppError('CONFLICT', 'This account is already connected'));
        }
        if (state === '23503') return err(new AppError('NOT_FOUND', 'Brand not found'));
        if (error instanceof AppError) return err(error);
        throw error;
      }
    },

    async setStatus(ref, change) {
      const row = await scoped(ref.tenantId, async (trx) => {
        const updated = await trx
          .updateTable('analytics.connections')
          .set({
            status: change.status,
            ...(change.clearError ? { last_error: null } : {}),
          })
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('id', '=', ref.connectionId)
          .returning(COLUMNS)
          .executeTakeFirstOrThrow();
        await audit(
          trx,
          auditEvent(
            ref.tenantId,
            change.actor,
            'analytics.connection_status_changed',
            ref.connectionId,
            {
              status: change.status,
            },
          ),
          deps.ids,
        );
        return updated;
      });
      return toView(row);
    },
  };
}
