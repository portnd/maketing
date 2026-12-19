import type { ContentWorkshopFiles, ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import type { Selectable } from 'kysely';
import type { WorkshopFileStore } from '../application/workshop-ports.js';
import type { ActorType, BrandId } from '../domain/content-item.js';
import type { WorkshopFile, WorkshopFileId } from '../domain/workshop.js';
import { narrow } from './narrow.js';

const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

function toFile(row: Selectable<ContentWorkshopFiles>): WorkshopFile {
  return {
    id: row.id as WorkshopFileId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    path: row.path,
    byteSize: Number(row.byte_size),
    sha256: row.sha256,
    savedBy: {
      type: narrow(ACTOR_TYPES, row.saved_by_type, 'saved_by_type'),
      id: row.saved_by_id,
    },
    savedAt: row.saved_at,
  };
}

export function workshopFileStore(trx: ScopedTransaction, tenantId: TenantId): WorkshopFileStore {
  return {
    async list(brandId) {
      const rows = await trx
        .selectFrom('content.workshop_files')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .orderBy('path')
        .execute();
      return rows.map(toFile);
    },

    async insert(file) {
      await trx
        .insertInto('content.workshop_files')
        .values({
          id: file.id,
          tenant_id: tenantId,
          brand_id: file.brandId,
          path: file.path,
          byte_size: file.byteSize,
          sha256: file.sha256,
          saved_by_type: file.savedBy.type,
          saved_by_id: file.savedBy.id,
          saved_at: file.savedAt,
        })
        .execute();
    },

    async remove(file) {
      await trx
        .deleteFrom('content.workshop_files')
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', file.brandId)
        .where('id', '=', file.id)
        .execute();
    },
  };
}
