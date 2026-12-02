/**
 * Tenant isolation suite (ENGINEERING_STANDARDS §4.3). Structural checks run over
 * EVERY table, so a new table without RLS fails CI automatically.
 */
import { uuidV7Generator } from '@agency-os/kernel';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withAccessScope } from '../src/access-scope.js';
import { createDatabase, type Database } from '../src/database.js';
import {
  appDatabase,
  asAdmin,
  postgres,
  seedTenantWithMember,
  type SeededTenant,
} from './support.js';

const APPLICATION_SCHEMAS = [
  'booking',
  'brand_brain',
  'content',
  'core',
  'feedback',
  'growth',
  'onboarding',
  'pipeline',
];

type AdminClient = Parameters<Parameters<typeof asAdmin>[0]>[0];

/** One row in every booking table for a tenant's brand (migration 0019). */
async function seedBooking(client: AdminClient, tenantId: string, brandId: string): Promise<void> {
  const [serviceId, providerId, areaId, customerId, bookingId] = Array.from({ length: 5 }, () =>
    uuidV7Generator.next(),
  );
  await client.query(
    `INSERT INTO booking.settings (id, tenant_id, brand_id, late_cancellation_hours) VALUES ($1, $2, $3, 24)`,
    [uuidV7Generator.next(), tenantId, brandId],
  );
  await client.query(
    `INSERT INTO booking.services (id, tenant_id, brand_id, name, duration_minutes, price_minor, currency, audience)
     VALUES ($1, $2, $3, 'Sound bath', 60, 250000, 'THB', 'b2c')`,
    [serviceId, tenantId, brandId],
  );
  await client.query(
    `INSERT INTO booking.providers (id, tenant_id, brand_id, display_name) VALUES ($1, $2, $3, 'Practitioner')`,
    [providerId, tenantId, brandId],
  );
  await client.query(
    `INSERT INTO booking.provider_services (tenant_id, brand_id, provider_id, service_id) VALUES ($1, $2, $3, $4)`,
    [tenantId, brandId, providerId, serviceId],
  );
  await client.query(
    `INSERT INTO booking.areas (id, tenant_id, brand_id, name, travel_minutes) VALUES ($1, $2, $3, 'Sathorn', 30)`,
    [areaId, tenantId, brandId],
  );
  await client.query(
    `INSERT INTO booking.weekly_hours (id, tenant_id, brand_id, provider_id, weekday, start_minute, end_minute)
     VALUES ($1, $2, $3, $4, 1, 540, 1080)`,
    [uuidV7Generator.next(), tenantId, brandId, providerId],
  );
  await client.query(
    `INSERT INTO booking.time_off (id, tenant_id, brand_id, provider_id, period)
     VALUES ($1, $2, $3, $4, tstzrange('2027-01-01', '2027-01-02', '[)'))`,
    [uuidV7Generator.next(), tenantId, brandId, providerId],
  );
  await client.query(
    `INSERT INTO booking.customers (id, tenant_id, brand_id, key_id, personal_data, created_by_type, created_by_id)
     VALUES ($1, $2, $3, 'k1', decode(repeat('00', 40), 'hex'), 'system', 'seed')`,
    [customerId, tenantId, brandId],
  );
  await client.query(
    `INSERT INTO booking.bookings (id, tenant_id, brand_id, service_id, provider_id, area_id, customer_id,
       starts_at, ends_at, blocked, status, channel, price_minor, currency, created_by_type, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '2027-01-04T03:00:00Z', '2027-01-04T04:00:00Z',
       tstzrange('2027-01-04T02:30:00Z', '2027-01-04T04:30:00Z', '[)'), 'confirmed', 'console', 250000, 'THB', 'system', 'seed')`,
    [bookingId, tenantId, brandId, serviceId, providerId, areaId, customerId],
  );
  await client.query(
    `INSERT INTO booking.reminders (id, tenant_id, booking_id, kind, session_starts_at, due_at, recorded_at)
     VALUES ($1, $2, $3, '24h', '2027-01-04T03:00:00Z', '2027-01-03T03:00:00Z', now())`,
    [uuidV7Generator.next(), tenantId, bookingId],
  );
}

interface TableSecurity {
  table: string;
  rls: boolean;
  forced: boolean;
  policies: number;
  hasTenantId: boolean;
}

async function tableSecurity(): Promise<TableSecurity[]> {
  return asAdmin(async (client) => {
    const result = await client.query<TableSecurity>(
      `SELECT n.nspname || '.' || c.relname AS table,
              c.relrowsecurity AS rls,
              c.relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
              EXISTS (SELECT 1 FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped) AS "hasTenantId"
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY($1)
        ORDER BY 1`,
      [APPLICATION_SCHEMAS],
    );
    return result.rows;
  });
}

describe('structural guarantees (every table)', () => {
  it('finds the application tables', async () => {
    expect((await tableSecurity()).map((t) => t.table)).toEqual([
      'booking.areas',
      'booking.bookings',
      'booking.customers',
      'booking.provider_services',
      'booking.providers',
      'booking.reminders',
      'booking.services',
      'booking.settings',
      'booking.time_off',
      'booking.weekly_hours',
      'brand_brain.brands',
      'brand_brain.document_chunks',
      'brand_brain.documents',
      'brand_brain.profile_extractions',
      'brand_brain.profiles',
      'content.item_metrics',
      'content.item_reviews',
      'content.items',
      'core.approval_requests',
      'core.audit_chain_heads',
      'core.audit_events',
      'core.cost_entries',
      'core.memberships',
      'core.outbox_events',
      'core.tenant_budgets',
      'core.tenants',
      'core.users',
      'feedback.gap_document_sources',
      'feedback.gap_documents',
      'feedback.gap_topics',
      'feedback.questions',
      'growth.lessons',
      'growth.settings',
      'growth.trend_observations',
      'growth.trend_signals',
      'growth.trend_state_changes',
      'onboarding.requirement_statuses',
      'pipeline.accounts',
      'pipeline.brand_settings',
      'pipeline.contacts',
      'pipeline.deals',
      'pipeline.outreach_drafts',
      'pipeline.proposal_lines',
      'pipeline.proposals',
    ]);
  });

  it('enables and FORCES row-level security with at least one policy on every table', async () => {
    const insecure = (await tableSecurity()).filter((t) => !t.rls || !t.forced || t.policies === 0);
    expect(insecure).toEqual([]);
  });

  it('scopes every tenant_id policy to the current tenant', async () => {
    const tenantTables = (await tableSecurity()).filter((t) => t.hasTenantId).map((t) => t.table);
    const unscoped = await asAdmin(async (client) => {
      const result = await client.query<{ table: string }>(
        `SELECT DISTINCT schemaname || '.' || tablename AS table FROM pg_policies
          WHERE schemaname || '.' || tablename = ANY($1)
            AND coalesce(qual, '') NOT LIKE '%current_tenant_id()%'
            AND NOT (roles @> ARRAY['agency_outbox_relay']::name[])`,
        [tenantTables],
      );
      return result.rows.map((row) => row.table);
    });
    // memberships also lets users see their own rows; every other tenant table is tenant-only.
    expect(unscoped).toEqual([]);
  });

  it('allows cross-tenant access only to the outbox relay: outbox events, confirmed bookings, live trends and approved lessons', async () => {
    const crossTenant = await asAdmin(async (client) => {
      const result = await client.query<{ table: string; policy: string; roles: string[] }>(
        `SELECT schemaname || '.' || tablename AS table, policyname AS policy, roles::text[] AS roles
           FROM pg_policies
          WHERE schemaname = ANY($1) AND coalesce(qual, '') NOT LIKE '%current_tenant_id()%'
          ORDER BY policyname`,
        [APPLICATION_SCHEMAS],
      );
      return result.rows;
    });
    expect(crossTenant).toEqual([
      // The reminder scan (migration 0019): four columns of confirmed bookings, nothing else.
      {
        table: 'booking.bookings',
        policy: 'bookings_reminder_scan',
        roles: ['agency_outbox_relay'],
      },
      // The growth scans (migration 0023): tenant ids of live trends and approved lessons only.
      {
        table: 'growth.lessons',
        policy: 'lessons_scheduler_read',
        roles: ['agency_outbox_relay'],
      },
      {
        table: 'core.outbox_events',
        policy: 'outbox_events_relay_read',
        roles: ['agency_outbox_relay'],
      },
      {
        table: 'core.outbox_events',
        policy: 'outbox_events_relay_update',
        roles: ['agency_outbox_relay'],
      },
      {
        table: 'growth.trend_signals',
        policy: 'trend_signals_scheduler_read',
        roles: ['agency_outbox_relay'],
      },
    ]);
  });

  it.each(['agency_app', 'agency_outbox_relay'])(
    'gives the %s role no superuser, BYPASSRLS, login or table ownership',
    async (roleName) => {
      const facts = await asAdmin(async (client) => {
        const role = await client.query<{
          rolsuper: boolean;
          rolbypassrls: boolean;
          rolcanlogin: boolean;
        }>('SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1', [
          roleName,
        ]);
        const owned = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_tables
            WHERE tableowner IN ($1::text, $1::text || '_login') AND schemaname = ANY($2)`,
          [roleName, APPLICATION_SCHEMAS],
        );
        return { role: role.rows[0], owned: owned.rows[0]?.count };
      });
      expect(facts.role).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: false });
      expect(facts.owned).toBe(0);
    },
  );
});

describe('behavioural guarantees', () => {
  let db: Database;
  let a: SeededTenant;
  let b: SeededTenant;

  beforeAll(async () => {
    db = appDatabase();
    [a, b] = await Promise.all([seedTenantWithMember(), seedTenantWithMember()]);
    // One row per tenant in every tenant-scoped table, inserted as superuser.
    await asAdmin(async (client) => {
      for (const tenant of [a, b]) {
        await client.query(
          `INSERT INTO core.approval_requests (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
           VALUES ($1, $2, 'content.publish', 'content_item', 'c-1', 'agent', 'content-agent')`,
          [uuidV7Generator.next(), tenant.tenantId],
        );
        await client.query(
          `INSERT INTO core.cost_entries (id, tenant_id, occurred_at, category, provider, quantity, unit, amount_micros, currency)
           VALUES ($1, $2, now(), 'llm', 'anthropic', 1000, 'input_tokens', 3000, 'USD')`,
          [uuidV7Generator.next(), tenant.tenantId],
        );
        await client.query(
          `INSERT INTO core.outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload, occurred_at)
           VALUES ($1, $2, 'booking', 'b-1', 'booking.created', '{}', now())`,
          [uuidV7Generator.next(), tenant.tenantId],
        );
        const brandId = uuidV7Generator.next();
        const documentId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, 'Brand')`,
          [brandId, tenant.tenantId],
        );
        await client.query(
          `INSERT INTO brand_brain.documents (id, tenant_id, brand_id, kind, title, content_sha256, char_count, chunk_count)
           VALUES ($1, $2, $3, 'note', 'Note', repeat('a', 64), 10, 1)`,
          [documentId, tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO brand_brain.document_chunks (id, tenant_id, brand_id, document_id, ordinal, content)
           VALUES ($1, $2, $3, $4, 0, 'chunk')`,
          [uuidV7Generator.next(), tenant.tenantId, brandId, documentId],
        );
        await client.query(
          `INSERT INTO brand_brain.profiles (id, tenant_id, brand_id, version, profile, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 1, '{}', 'system', 'seed')`,
          [uuidV7Generator.next(), tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO brand_brain.profile_extractions (id, tenant_id, brand_id, requested_by_type, requested_by_id)
           VALUES ($1, $2, $3, 'system', 'seed')`,
          [uuidV7Generator.next(), tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO core.tenant_budgets (tenant_id, monthly_cap_micros, currency) VALUES ($1, 100000000, 'USD')`,
          [tenant.tenantId],
        );
        await client.query(
          `INSERT INTO onboarding.requirement_statuses (tenant_id, brand_id, requirement_key, status, owner, updated_by_type, updated_by_id)
           VALUES ($1, $2, 'media.approved_budget', 'requested', 'client', 'system', 'seed')`,
          [tenant.tenantId, brandId],
        );
        await seedBooking(client, tenant.tenantId, brandId);
        const accountId = uuidV7Generator.next();
        const contactId = uuidV7Generator.next();
        const dealId = uuidV7Generator.next();
        const proposalId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO pipeline.brand_settings (tenant_id, brand_id, updated_by_type, updated_by_id)
           VALUES ($1, $2, 'system', 'seed')`,
          [tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO pipeline.accounts (id, tenant_id, brand_id, name, source, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 'Account', 'referral', 'system', 'seed')`,
          [accountId, tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO pipeline.contacts (id, tenant_id, brand_id, account_id, full_name, source, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, 'Contact', 'referral', 'system', 'seed')`,
          [contactId, tenant.tenantId, brandId, accountId],
        );
        await client.query(
          `INSERT INTO pipeline.deals (id, tenant_id, brand_id, account_id, title, value_minor, currency, stage_changed_at, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, 'Deal', 100, 'THB', now(), 'system', 'seed')`,
          [dealId, tenant.tenantId, brandId, accountId],
        );
        await client.query(
          `INSERT INTO pipeline.outreach_drafts (id, tenant_id, brand_id, account_id, contact_id, channel, body, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, $5, 'linkedin', 'Hello', 'system', 'seed')`,
          [uuidV7Generator.next(), tenant.tenantId, brandId, accountId, contactId],
        );
        await client.query(
          `INSERT INTO pipeline.proposals (id, tenant_id, brand_id, deal_id, title, currency, subtotal_minor, discount_minor, vat_rate_bp, vat_minor, total_minor, valid_until, body_markdown, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, 'Proposal', 'THB', 100, 0, 700, 7, 107, '2030-01-01', 'Body', 'system', 'seed')`,
          [proposalId, tenant.tenantId, brandId, dealId],
        );
        await client.query(
          `INSERT INTO pipeline.proposal_lines (tenant_id, proposal_id, position, description, quantity, unit_price_minor, line_total_minor)
           VALUES ($1, $2, 0, 'Line', 1, 100, 100)`,
          [tenant.tenantId, proposalId],
        );
        const itemId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO content.items (id, tenant_id, brand_id, format, channel, audience, language, title, status, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 'caption', 'instagram', 'b2c', 'th', 'Post', 'draft', 'system', 'seed')`,
          [itemId, tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO content.item_metrics (tenant_id, item_id, reach, engagements, link_clicks, bookings, recorded_by_type, recorded_by_id)
           VALUES ($1, $2, 10, 1, 0, 0, 'system', 'seed')`,
          [tenant.tenantId, itemId],
        );
        const topicId = uuidV7Generator.next();
        const questionId = uuidV7Generator.next();
        const gapDocumentId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO feedback.gap_topics (id, tenant_id, brand_id, name, status, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 'Parking', 'drafting', 'system', 'seed')`,
          [topicId, tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO feedback.questions (id, tenant_id, brand_id, channel, text, occurred_at, topic_id, recorded_by_type, recorded_by_id)
           VALUES ($1, $2, $3, 'line', 'Where can I park?', now(), $4, 'system', 'seed')`,
          [questionId, tenant.tenantId, brandId, topicId],
        );
        await client.query(
          `INSERT INTO feedback.gap_documents (id, tenant_id, brand_id, topic_id, title, kind, body, status, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, 'Parking', 'faq', 'Floor B1', 'draft', 'system', 'seed')`,
          [gapDocumentId, tenant.tenantId, brandId, topicId],
        );
        await client.query(
          `INSERT INTO feedback.gap_document_sources (tenant_id, document_id, question_id) VALUES ($1, $2, $3)`,
          [tenant.tenantId, gapDocumentId, questionId],
        );
        const reviewId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO core.approval_requests (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
           VALUES ($1, $2, 'content.review', 'content_item', $3, 'agent', 'seed')`,
          [reviewId, tenant.tenantId, itemId],
        );
        await client.query(
          `INSERT INTO content.item_reviews (id, tenant_id, brand_id, item_id, round, submitted_at, findings, missing_disclaimers)
           VALUES ($1, $2, $3, $4, 1, now(), 0, 0)`,
          [reviewId, tenant.tenantId, brandId, itemId],
        );
        await client.query(
          `INSERT INTO growth.settings (tenant_id, brand_id, updated_by_type, updated_by_id)
           VALUES ($1, $2, 'system', 'seed')`,
          [tenant.tenantId, brandId],
        );
        const signalId = uuidV7Generator.next();
        await client.query(
          `INSERT INTO growth.trend_signals (id, tenant_id, brand_id, source_type, topic, topic_key, summary, state, momentum, peak_momentum, state_changed_at, first_observed_on, last_observed_on, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 'search_console_rising', 'Topic', 'topic', 'Summary', 'rising', 50, 50, now(), '2026-12-01', '2026-12-01', 'system', 'seed')`,
          [signalId, tenant.tenantId, brandId],
        );
        await client.query(
          `INSERT INTO growth.trend_observations (id, tenant_id, signal_id, observed_on, metric_text, recorded_by_type, recorded_by_id)
           VALUES ($1, $2, $3, '2026-12-01', 'metric', 'system', 'seed')`,
          [uuidV7Generator.next(), tenant.tenantId, signalId],
        );
        await client.query(
          `INSERT INTO growth.trend_state_changes (id, tenant_id, signal_id, to_state, momentum, changed_at)
           VALUES ($1, $2, $3, 'rising', 50, now())`,
          [uuidV7Generator.next(), tenant.tenantId, signalId],
        );
        await client.query(
          `INSERT INTO growth.lessons (id, tenant_id, brand_id, statement, area, metric, direction, scope_format, evidence, evidence_from, evidence_to, evaluation, status, created_by_type, created_by_id)
           VALUES ($1, $2, $3, 'Lesson', 'hook', 'leads_per_item', 'higher', 'caption', '{}', '2026-11-01', '2026-11-30', '{}', 'rejected', 'system', 'seed')`,
          [uuidV7Generator.next(), tenant.tenantId, brandId],
        );
      }
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  const TENANT_TABLES = [
    'booking.areas',
    'booking.bookings',
    'booking.customers',
    'booking.provider_services',
    'booking.providers',
    'booking.reminders',
    'booking.services',
    'booking.settings',
    'booking.time_off',
    'booking.weekly_hours',
    'brand_brain.brands',
    'brand_brain.document_chunks',
    'brand_brain.documents',
    'brand_brain.profile_extractions',
    'brand_brain.profiles',
    'content.item_metrics',
    'content.item_reviews',
    'content.items',
    'core.approval_requests',
    'core.cost_entries',
    'core.outbox_events',
    'core.tenant_budgets',
    'feedback.gap_document_sources',
    'feedback.gap_documents',
    'feedback.gap_topics',
    'feedback.questions',
    'growth.lessons',
    'growth.settings',
    'growth.trend_observations',
    'growth.trend_signals',
    'growth.trend_state_changes',
    'onboarding.requirement_statuses',
    'pipeline.accounts',
    'pipeline.brand_settings',
    'pipeline.contacts',
    'pipeline.deals',
    'pipeline.outreach_drafts',
    'pipeline.proposal_lines',
    'pipeline.proposals',
  ] as const;

  it.each(TENANT_TABLES)('%s: a tenant sees only its own rows', async (table) => {
    const tenantIds = await withAccessScope(db, { tenantId: a.tenantId }, async (trx) => {
      const result = await sql<{
        tenant_id: string;
      }>`SELECT tenant_id FROM ${sql.table(table)}`.execute(trx);
      return [...new Set(result.rows.map((row) => row.tenant_id))];
    });
    expect(tenantIds).toEqual([a.tenantId]);
  });

  it.each([
    ...TENANT_TABLES,
    'core.tenants',
    'core.users',
    'core.memberships',
    'core.audit_events',
  ])('%s: no rows are visible without an access scope', async (table) => {
    const count = await withAccessScope(db, {}, async (trx) => {
      const result = await sql<{
        count: number;
      }>`SELECT count(*)::int AS count FROM ${sql.table(table)}`.execute(trx);
      return result.rows[0]?.count;
    });
    expect(count).toBe(0);
  });

  it.each(TENANT_TABLES)('%s: cannot write rows for another tenant', async (table) => {
    const attempt = withAccessScope(db, { tenantId: a.tenantId }, async (trx) => {
      await sql`UPDATE ${sql.table(table)} SET tenant_id = ${b.tenantId} WHERE tenant_id = ${a.tenantId}`.execute(
        trx,
      );
    });
    await expect(attempt).rejects.toThrow(/row-level security|permission denied/);
  });

  it.each(['brand_brain.documents', 'brand_brain.document_chunks'])(
    '%s: erasure cannot reach another tenant',
    async (table) => {
      const deleted = await withAccessScope(db, { tenantId: a.tenantId }, async (trx) => {
        const result =
          await sql`DELETE FROM ${sql.table(table)} WHERE tenant_id = ${b.tenantId}`.execute(trx);
        return result.numAffectedRows;
      });
      expect(deleted).toBe(0n);
      const remaining = await withAccessScope(db, { tenantId: b.tenantId }, async (trx) => {
        const result = await sql<{
          count: number;
        }>`SELECT count(*)::int AS count FROM ${sql.table(table)}`.execute(trx);
        return result.rows[0]?.count;
      });
      expect(remaining).toBeGreaterThan(0);
    },
  );

  it('rejects inserting into another tenant via WITH CHECK', async () => {
    const attempt = withAccessScope(db, { tenantId: a.tenantId }, (trx) =>
      trx
        .insertInto('core.cost_entries')
        .values({
          id: uuidV7Generator.next(),
          tenant_id: b.tenantId,
          occurred_at: new Date(),
          category: 'llm',
          provider: 'anthropic',
          quantity: 1,
          unit: 'output_tokens',
          amount_micros: 1,
          currency: 'USD',
        })
        .execute(),
    );
    await expect(attempt).rejects.toThrow(/row-level security/);
  });

  it('sees only the current tenant and its members', async () => {
    const visible = await withAccessScope(db, { tenantId: a.tenantId }, async (trx) => ({
      tenants: await trx.selectFrom('core.tenants').select('id').execute(),
      users: await trx.selectFrom('core.users').select('id').execute(),
      memberships: await trx.selectFrom('core.memberships').select('tenant_id').execute(),
    }));
    expect(visible.tenants).toEqual([{ id: a.tenantId }]);
    expect(visible.users).toEqual([{ id: a.userId }]);
    expect(visible.memberships).toEqual([{ tenant_id: a.tenantId }]);
  });

  it('lets a signed-in user resolve themselves by IdP subject only', async () => {
    const found = await withAccessScope(db, { idpSubject: a.idpSubject }, (trx) =>
      trx.selectFrom('core.users').select('id').execute(),
    );
    expect(found).toEqual([{ id: a.userId }]);
  });

  it('lets a user list their own memberships and tenants across tenants', async () => {
    const own = await withAccessScope(db, { userId: a.userId }, async (trx) => ({
      memberships: await trx.selectFrom('core.memberships').select('tenant_id').execute(),
      tenants: await trx.selectFrom('core.tenants').select('id').execute(),
    }));
    expect(own.memberships).toEqual([{ tenant_id: a.tenantId }]);
    expect(own.tenants).toEqual([{ id: a.tenantId }]);
  });

  it('fails closed on a malformed tenant setting', async () => {
    const attempt = db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', 'not-a-uuid', true)`.execute(trx);
      await sql`SELECT count(*) FROM core.cost_entries`.execute(trx);
    });
    await expect(attempt).rejects.toThrow(/invalid input syntax for type uuid/);
  });

  it('does not leak the scope to the next transaction on the same pooled connection', async () => {
    const single = appDatabase();
    try {
      await withAccessScope(single, { tenantId: a.tenantId }, () => Promise.resolve());
      const leaked = await sql<{
        tenant: string | null;
      }>`SELECT core.current_tenant_id() AS tenant`.execute(single);
      expect(leaked.rows[0]?.tenant).toBeNull();
    } finally {
      await single.destroy();
    }
  });

  it.each([
    ["INSERT INTO core.tenants (id, slug, name) VALUES (gen_random_uuid(), 'x-tenant', 'X')"],
    ["UPDATE core.users SET display_name = 'x'"],
    ['DELETE FROM core.memberships'],
    ['DELETE FROM core.cost_entries'],
    // Erasure covers documents only (migration 0011); brands and profiles are offboarding.
    ['DELETE FROM brand_brain.brands'],
    ['DELETE FROM brand_brain.profiles'],
    ['DELETE FROM brand_brain.profile_extractions'],
    // Requirement statuses change; they are never deleted (migration 0018).
    ['DELETE FROM onboarding.requirement_statuses'],
    // Bookings are cancelled and catalogue rows deactivated, never deleted (migration 0019).
    ['DELETE FROM booking.bookings'],
    ['DELETE FROM booking.customers'],
    ['DELETE FROM booking.services'],
    ['DELETE FROM booking.reminders'],
    ['UPDATE booking.reminders SET kind = kind'],
    // Pipeline records are history; erasing personal data is the paused PDPA work (migration 0021).
    ['DELETE FROM pipeline.accounts'],
    ['DELETE FROM pipeline.contacts'],
    ['DELETE FROM pipeline.deals'],
    ['DELETE FROM pipeline.outreach_drafts'],
    ['DELETE FROM pipeline.proposals'],
    ['DELETE FROM pipeline.proposal_lines'],
    ["UPDATE pipeline.proposal_lines SET description = 'x'"],
    // Content is archived, never deleted (migration 0022).
    ['DELETE FROM content.items'],
    ['DELETE FROM content.item_metrics'],
    // Topics are dismissed and drafts discarded, never deleted; questions wait for the paused
    // PDPA retention work (migration 0023). Citations are added or removed, never changed.
    ['DELETE FROM feedback.questions'],
    ['DELETE FROM feedback.gap_topics'],
    ['DELETE FROM feedback.gap_documents'],
    ['UPDATE feedback.gap_document_sources SET question_id = question_id'],
    ['DELETE FROM content.item_reviews'],
    // Signals are dismissed and lessons retired, never deleted; history is append-only (0024).
    ['DELETE FROM growth.trend_signals'],
    ['DELETE FROM growth.trend_observations'],
    ['DELETE FROM growth.lessons'],
    ['DELETE FROM growth.settings'],
    ['UPDATE growth.trend_state_changes SET momentum = 1'],
  ])('denies the application role privileges it was never granted: %s', async (statement) => {
    const attempt = withAccessScope(db, { tenantId: a.tenantId }, async (trx) => {
      await sql.raw(statement).execute(trx);
    });
    await expect(attempt).rejects.toThrow(/permission denied/);
  });
});

describe('outbox relay role', () => {
  let relay: Database;
  let a: SeededTenant;
  let b: SeededTenant;
  const ids = { a: uuidV7Generator.next(), b: uuidV7Generator.next() };

  beforeAll(async () => {
    relay = createDatabase({
      connectionString: postgres().relayUrl,
      applicationName: 'relay-tests',
      maxConnections: 2,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    [a, b] = await Promise.all([seedTenantWithMember(), seedTenantWithMember()]);
    await asAdmin(async (client) => {
      for (const [id, tenant] of [
        [ids.a, a],
        [ids.b, b],
      ] as const) {
        await client.query(
          `INSERT INTO core.outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload, occurred_at)
           VALUES ($1, $2, 'booking', 'b-1', 'booking.created', '{}', now())`,
          [id, tenant.tenantId],
        );
      }
    });
  });

  afterAll(async () => {
    await relay.destroy();
  });

  it('reads pending events of every tenant', async () => {
    const seen = await relay
      .selectFrom('core.outbox_events')
      .select('id')
      .where('id', 'in', [ids.a, ids.b])
      .execute();
    expect(seen.map((row) => row.id).sort()).toEqual([ids.a, ids.b].sort());
  });

  it('may update delivery bookkeeping columns', async () => {
    const result = await relay
      .updateTable('core.outbox_events')
      .set({ attempts: '1', last_error: 'timeout' })
      .where('id', '=', ids.a)
      .executeTakeFirst();
    expect(result.numUpdatedRows).toBe(1n);
  });

  it.each([
    ['UPDATE core.outbox_events SET payload = \'{"forged":true}\''],
    ['UPDATE core.outbox_events SET tenant_id = gen_random_uuid()'],
    ['DELETE FROM core.outbox_events'],
    [
      "INSERT INTO core.outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload, occurred_at) VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'x', 'x.y', '{}', now())",
    ],
    ['SELECT count(*) FROM core.tenants'],
    ['SELECT count(*) FROM core.users'],
    ['SELECT count(*) FROM core.audit_events'],
  ])('is denied: %s', async (statement) => {
    await expect(sql.raw(statement).execute(relay)).rejects.toThrow(/permission denied/);
  });
});
