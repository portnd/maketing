import type { ContentIdeas, ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import type { Selectable } from 'kysely';
import type { IdeaStore } from '../application/production-ports.js';
import {
  CONTENT_AUDIENCES,
  CONTENT_GOALS,
  HOOK_TYPES,
  type ActorType,
  type BrandId,
  type ContentItemId,
} from '../domain/content-item.js';
import type { ContentIdea, IdeaBatchId, IdeaId } from '../domain/ideas.js';
import type { ProductionJobId } from '../domain/production.js';
import { narrow } from './narrow.js';

const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

const toIdea = (row: Selectable<ContentIdeas>, tenantId: TenantId): ContentIdea => ({
  id: row.id as IdeaId,
  tenantId,
  brandId: row.brand_id as BrandId,
  batchId: row.batch_id as IdeaBatchId,
  position: Number(row.position),
  group: row.customer_group,
  audience: narrow(CONTENT_AUDIENCES, row.audience, 'audience'),
  personaId: row.persona_id,
  title: row.title,
  hook: row.hook,
  hookType: row.hook_type === null ? null : narrow(HOOK_TYPES, row.hook_type, 'hook type'),
  goal: row.goal === null ? null : narrow(CONTENT_GOALS, row.goal, 'goal'),
  reason: row.reason,
  brief: row.brief,
  sources: row.sources,
  itemId: row.item_id as ContentItemId | null,
});

export function ideaStore(trx: ScopedTransaction, tenantId: TenantId): IdeaStore {
  const ideas = () => trx.selectFrom('content.ideas').selectAll().where('tenant_id', '=', tenantId);
  return {
    async insert(batch) {
      await trx
        .insertInto('content.idea_batches')
        .values({
          id: batch.id,
          tenant_id: tenantId,
          brand_id: batch.brandId,
          job_id: batch.jobId,
          worked: [...batch.learned.worked],
          not_worked: [...batch.learned.notWorked],
          gaps: [...batch.learned.gaps],
          created_by_type: batch.createdBy.type,
          created_by_id: batch.createdBy.id,
          created_at: batch.createdAt,
        })
        .execute();
      await trx
        .insertInto('content.ideas')
        .values(
          batch.ideas.map((idea) => ({
            id: idea.id,
            tenant_id: tenantId,
            brand_id: idea.brandId,
            batch_id: idea.batchId,
            position: idea.position,
            customer_group: idea.group,
            audience: idea.audience,
            persona_id: idea.personaId,
            title: idea.title,
            hook: idea.hook,
            hook_type: idea.hookType,
            goal: idea.goal,
            reason: idea.reason,
            brief: idea.brief,
            sources: [...idea.sources],
          })),
        )
        .execute();
    },

    async latest(brandId) {
      const batch = await trx
        .selectFrom('content.idea_batches')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (batch === undefined) return undefined;
      const rows = await ideas().where('batch_id', '=', batch.id).orderBy('position').execute();
      return {
        id: batch.id as IdeaBatchId,
        tenantId,
        brandId,
        jobId: batch.job_id as ProductionJobId,
        learned: { worked: batch.worked, notWorked: batch.not_worked, gaps: batch.gaps },
        createdBy: {
          type: narrow(ACTOR_TYPES, batch.created_by_type, 'actor type'),
          id: batch.created_by_id,
        },
        createdAt: batch.created_at,
        ideas: rows.map((row) => toIdea(row, tenantId)),
      };
    },

    async findForUpdate(brandId, ids) {
      const rows = await ideas()
        .where('brand_id', '=', brandId)
        .where('id', 'in', ids)
        .orderBy('id')
        .forUpdate()
        .execute();
      return rows
        .map((row) => toIdea(row, tenantId))
        .sort((one, other) => one.position - other.position);
    },

    async markOrdered(idea, itemId, at) {
      await trx
        .updateTable('content.ideas')
        .set({ item_id: itemId, ordered_at: at })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', idea)
        .execute();
    },
  };
}
