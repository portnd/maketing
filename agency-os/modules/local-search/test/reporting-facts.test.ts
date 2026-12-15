/** Local Search aggregates for the progress reports (ADR 0052) against PostgreSQL 17. */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalSearchReportingFacts } from '../src/infrastructure/kysely-reporting-facts.js';
import { admin, appDatabase, ids, newWorld, type World } from './support.js';
import type { Database } from '@agency-os/db';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

async function location(world: World): Promise<string> {
  const id = ids.next();
  await admin((client) =>
    client.query(
      `INSERT INTO local_search.locations (id, tenant_id, brand_id, maps_url, name, created_by_type, created_by_id)
       VALUES ($1, $2, $3, $4, 'Shop', 'user', 'u')`,
      [id, world.tenantId, world.brandId, `https://maps.app.goo.gl/${id.slice(0, 8)}`],
    ),
  );
  return id;
}

const snapshot = (
  world: World,
  locationId: string,
  capturedOn: string,
  rating: number,
  count: number,
) =>
  admin((client) =>
    client.query(
      `INSERT INTO local_search.rating_snapshots
         (id, tenant_id, brand_id, location_id, captured_on, rating_x100, review_count, source, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual', 'user', 'u')`,
      [ids.next(), world.tenantId, world.brandId, locationId, capturedOn, rating, count],
    ),
  );

const review = (world: World, locationId: string, reviewedOn: string, importedAt: string) =>
  admin((client) =>
    client.query(
      `INSERT INTO local_search.reviews
         (id, tenant_id, brand_id, location_id, external_hash, rating, reviewed_on, escalation, imported_by_type, imported_by_id, created_at)
       VALUES ($1, $2, $3, $4, $5, 5, $6, 'none', 'user', 'u', $7)`,
      [
        ids.next(),
        world.tenantId,
        world.brandId,
        locationId,
        hash(`${locationId}${reviewedOn}${String(Math.random())}`),
        reviewedOn,
        importedAt,
      ],
    ),
  );

describe('local search reporting facts', () => {
  let db: Database;
  beforeAll(() => {
    db = appDatabase('local-search-reporting-facts');
  });
  afterAll(async () => {
    await db.destroy();
  });

  it('counts reviews by review date and knows the span the imports cover', async () => {
    const world = await newWorld();
    const facts = createLocalSearchReportingFacts(db);
    const empty = await facts.reviewActivity(world, { from: '2026-12-01', to: '2026-12-07' });
    expect(empty).toEqual({ firstReviewedOn: null, lastImportedOn: null, reviewsInRange: 0 });
    const shop = await location(world);
    await review(world, shop, '2025-03-02', '2026-12-08T02:00:00Z');
    await review(world, shop, '2026-12-01', '2026-12-08T02:00:00Z');
    await review(world, shop, '2026-12-07', '2026-12-08T02:00:00Z');
    // Imported at 23:30 on the 10th in Bangkok.
    await review(world, shop, '2026-12-08', '2026-12-10T16:30:00Z');
    expect(await facts.reviewActivity(world, { from: '2026-12-01', to: '2026-12-07' })).toEqual({
      firstReviewedOn: '2025-03-02',
      lastImportedOn: '2026-12-10',
      reviewsInRange: 2,
    });
    const other = await newWorld();
    expect(
      (
        await facts.reviewActivity(
          { tenantId: other.tenantId, brandId: world.brandId },
          { from: '2025-01-01', to: '2026-12-31' },
        )
      ).reviewsInRange,
    ).toBe(0);
  });

  it('takes the newest snapshot of each listing inside the window', async () => {
    const world = await newWorld();
    const facts = createLocalSearchReportingFacts(db);
    const [a, b] = [await location(world), await location(world)];
    await snapshot(world, a, '2026-11-01', 450, 20);
    await snapshot(world, a, '2026-12-05', 460, 25);
    await snapshot(world, a, '2026-12-20', 480, 40);
    await snapshot(world, b, '2026-12-01', 500, 5);
    const rows = await facts.latestSnapshots(world, { from: '2026-11-10', to: '2026-12-14' });
    expect([...rows].sort((x, y) => x.capturedOn.localeCompare(y.capturedOn))).toEqual([
      { locationId: b, capturedOn: '2026-12-01', ratingX100: 500, reviewCount: 5 },
      { locationId: a, capturedOn: '2026-12-05', ratingX100: 460, reviewCount: 25 },
    ]);
    expect(await facts.latestSnapshots(world, { from: '2026-01-01', to: '2026-01-31' })).toEqual(
      [],
    );
  });
});
