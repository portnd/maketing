import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database } from '@agency-os/db';
import { AppError, err, ok, type IdGenerator } from '@agency-os/kernel';
import type { RequirementStatusStore } from '../application/ports.js';
import type { RecordedStatus, RequirementStatus } from '../domain/readiness.js';
import type { Owner } from '../domain/registry.js';

const COLUMNS = [
  'requirement_key',
  'status',
  'owner',
  'note',
  'evidence_url',
  'updated_at',
] as const;

interface Row {
  requirement_key: string;
  status: string;
  owner: string;
  note: string | null;
  evidence_url: string | null;
  updated_at: Date;
}

/** The CHECK constraints guarantee the status and owner values. */
function toRecorded(row: Row): RecordedStatus {
  return {
    key: row.requirement_key,
    status: row.status as RequirementStatus,
    owner: row.owner as Owner,
    note: row.note,
    evidenceUrl: row.evidence_url,
    updatedAt: row.updated_at,
  };
}

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

/** Requirement statuses in PostgreSQL (agency_app, tenant scope); audit in the same transaction. */
export function createRequirementStatusStore(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly now: () => Date;
}): RequirementStatusStore {
  return {
    async list(ref) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('onboarding.requirement_statuses')
          .select(COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .orderBy('requirement_key')
          .execute(),
      );
      return rows.map(toRecorded);
    },

    async record(ref, change) {
      try {
        const row = await withAccessScope(deps.db, { tenantId: ref.tenantId }, async (trx) => {
          const fields = {
            status: change.status,
            owner: change.owner,
            note: change.note,
            evidence_url: change.evidenceUrl,
            updated_by_type: change.actor.type,
            updated_by_id: change.actor.id,
          };
          const saved = await trx
            .insertInto('onboarding.requirement_statuses')
            .values({
              tenant_id: ref.tenantId,
              brand_id: ref.brandId,
              requirement_key: change.key,
              ...fields,
            })
            .onConflict((conflict) =>
              conflict.columns(['tenant_id', 'brand_id', 'requirement_key']).doUpdateSet(fields),
            )
            .returning(COLUMNS)
            .executeTakeFirstOrThrow();
          // Key and status only: the note is free text and may name people.
          const audited = await appendAuditEvent(
            trx,
            {
              tenantId: ref.tenantId,
              occurredAt: deps.now(),
              actor: change.actor,
              action: 'onboarding.requirement_status_changed',
              target: { type: 'brand', id: ref.brandId },
              metadata: { key: change.key, status: change.status },
            },
            deps.ids,
          );
          if (!audited.ok) throw audited.error;
          return saved;
        });
        return ok(toRecorded(row));
      } catch (error) {
        if (sqlState(error) === '23503') return err(new AppError('NOT_FOUND', 'Brand not found'));
        throw error;
      }
    },
  };
}
