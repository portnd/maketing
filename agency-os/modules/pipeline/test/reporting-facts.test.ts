/** Pipeline aggregates for the progress reports (ADR 0052) against PostgreSQL 17. */
import type { Database } from '@agency-os/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPipelineReportingFacts } from '../src/infrastructure/kysely-reporting-facts.js';
import { admin, appDatabase, ids, newWorld, type World } from './support.js';

async function account(world: World, createdAt: string): Promise<string> {
  const id = ids.next();
  await admin((client) =>
    client.query(
      `INSERT INTO pipeline.accounts (id, tenant_id, brand_id, name, source, created_by_type, created_by_id, created_at)
       VALUES ($1, $2, $3, $4, 'referral', 'user', 'u', $5)`,
      [id, world.tenantId, world.brandId, `Account ${id.slice(-6)}`, createdAt],
    ),
  );
  return id;
}

const deal = (
  world: World,
  accountId: string,
  stage: string,
  createdAt: string,
  stageChangedAt: string,
  valueMinor = 100_000,
  currency = 'THB',
) =>
  admin((client) =>
    client.query(
      `INSERT INTO pipeline.deals (id, tenant_id, brand_id, account_id, title, value_minor, currency, stage,
         stage_changed_at, created_by_type, created_by_id, created_at)
       VALUES ($1, $2, $3, $4, 'Workshop', $5, $6, $7, $8, 'user', 'u', $9)`,
      [
        ids.next(),
        world.tenantId,
        world.brandId,
        accountId,
        valueMinor,
        currency,
        stage,
        stageChangedAt,
        createdAt,
      ],
    ),
  );

describe('pipeline reporting facts', () => {
  let db: Database;
  beforeAll(() => {
    db = appDatabase('pipeline-reporting-facts');
  });
  afterAll(async () => {
    await db.destroy();
  });

  it('knows nothing before the first record', async () => {
    const world = await newWorld();
    const facts = createPipelineReportingFacts(db);
    expect(await facts.activity(world, { from: '2026-12-01', to: '2026-12-07' })).toEqual({
      trackedFrom: null,
      dealsCreated: 0,
      won: [],
    });
  });

  it('counts deals created and won in Bangkok days, won value per currency', async () => {
    const world = await newWorld();
    const facts = createPipelineReportingFacts(db);
    // The account is new, but a deal backdated to 20 Nov starts the tracking.
    const acme = await account(world, '2026-11-30T16:30:00Z');
    // 00:30 on 1 Dec in Bangkok: inside the range.
    await deal(world, acme, 'lead', '2026-11-30T17:30:00Z', '2026-11-30T17:30:00Z');
    await deal(world, acme, 'won', '2026-11-20T03:00:00Z', '2026-12-03T03:00:00Z', 250_000);
    await deal(world, acme, 'won', '2026-12-02T03:00:00Z', '2026-12-06T03:00:00Z', 5_000, 'USD');
    // Won after the range ends (00:10 on the 8th in Bangkok).
    await deal(world, acme, 'won', '2026-12-02T03:00:00Z', '2026-12-07T17:10:00Z', 999_999);
    expect(await facts.activity(world, { from: '2026-12-01', to: '2026-12-07' })).toEqual({
      trackedFrom: '2026-11-20',
      dealsCreated: 3,
      won: [
        { currency: 'THB', deals: 1, valueMinor: 250_000 },
        { currency: 'USD', deals: 1, valueMinor: 5_000 },
      ],
    });
    const other = await newWorld();
    expect(
      (
        await facts.activity(
          { tenantId: other.tenantId, brandId: world.brandId },
          { from: '2026-12-01', to: '2026-12-07' },
        )
      ).dealsCreated,
    ).toBe(0);
  });
});
