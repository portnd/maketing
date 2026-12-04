/**
 * The database's own guards (migration 0048), checked without the application in front: a write
 * path that skips the domain still cannot break these rules.
 */
import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, appDatabase, ids, newWorld, type World } from './support.js';

let db: Database;

beforeAll(() => {
  db = appDatabase('local-search-constraint-tests');
});

afterAll(async () => {
  await db.destroy();
});

interface Seeded extends World {
  readonly locationId: string;
  readonly reviewId: string;
}

const HASH = 'a'.repeat(64);

async function seeded(): Promise<Seeded> {
  const world = await newWorld();
  const locationId = ids.next();
  const reviewId = ids.next();
  await admin(async (client) => {
    await client.query(
      `INSERT INTO local_search.locations (id, tenant_id, brand_id, place_id, name, created_by_type, created_by_id)
       VALUES ($1, $2, $3, 'ChIJabcdefghij', 'Listing', 'user', 'u')`,
      [locationId, world.tenantId, world.brandId],
    );
    await client.query(
      `INSERT INTO local_search.reviews (id, tenant_id, brand_id, location_id, external_hash, rating, reviewed_on, escalation, escalated_at, imported_by_type, imported_by_id)
       VALUES ($1, $2, $3, $4, $5, 2, '2026-11-01', 'open', now(), 'user', 'u')`,
      [reviewId, world.tenantId, world.brandId, locationId, HASH],
    );
  });
  return { ...world, locationId, reviewId };
}

const asApp = <T>(
  world: World,
  statement: (trx: Parameters<Parameters<typeof withAccessScope>[2]>[0]) => Promise<T>,
) => withAccessScope(db, { tenantId: world.tenantId }, statement);

/** Runs one INSERT as the admin and returns the error it raised (or undefined). */
async function failure(text: string, values: readonly unknown[]): Promise<string | undefined> {
  try {
    await admin((client) => client.query(text, [...values]));
    return undefined;
  } catch (error) {
    const fields = error as { constraint?: string; message?: string };
    return fields.constraint ?? fields.message;
  }
}

describe('locations', () => {
  it.each([
    ['locations_identified', { place_id: null }],
    ['locations_place_id_format', { place_id: 'short' }],
    ['locations_maps_url_https', { maps_url: 'http://maps.example' }],
    ['locations_review_url_https', { review_url: 'https://has space' }],
    ['locations_categories_valid', { categories: [''] }],
    ['locations_hours_shape', { hours: '{}' }],
  ])('refuses %s', async (constraint, overrides) => {
    const world = await newWorld();
    const row = {
      place_id: 'ChIJabcdefghij' as string | null,
      maps_url: null as string | null,
      review_url: null as string | null,
      categories: [] as string[],
      hours: '[]',
      ...overrides,
    };
    expect(
      await failure(
        `INSERT INTO local_search.locations (id, tenant_id, brand_id, place_id, maps_url, review_url, categories, hours, name, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'L', 'user', 'u')`,
        [
          ids.next(),
          world.tenantId,
          world.brandId,
          row.place_id,
          row.maps_url,
          row.review_url,
          row.categories,
          row.hours,
        ],
      ),
    ).toBe(constraint);
  });

  it('holds one row per Google place and brand', async () => {
    const world = await seeded();
    expect(
      await failure(
        `INSERT INTO local_search.locations (id, tenant_id, brand_id, place_id, name, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'ChIJabcdefghij', 'Again', 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId],
      ),
    ).toBe('locations_brand_place_key');
  });
});

describe('ratings and reviews', () => {
  it('keeps rating snapshots in range, one per day, append-only', async () => {
    const world = await seeded();
    const insert = (rating: number, day: string) =>
      failure(
        `INSERT INTO local_search.rating_snapshots (id, tenant_id, brand_id, location_id, captured_on, rating_x100, review_count, source, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, 10, 'manual', 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId, world.locationId, day, rating],
      );
    expect(await insert(99, '2026-11-01')).toBe('rating_snapshots_rating_range');
    expect(await insert(470, '2026-11-01')).toBeUndefined();
    expect(await insert(480, '2026-11-01')).toBe('rating_snapshots_one_per_day');
    await expect(
      asApp(world, (trx) =>
        sql`UPDATE local_search.rating_snapshots SET review_count = 11`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('escalates exactly the 1–3 star reviews and dedupes by listing and hash', async () => {
    const world = await seeded();
    const insert = (rating: number, escalation: string, hash: string) =>
      failure(
        `INSERT INTO local_search.reviews (id, tenant_id, brand_id, location_id, external_hash, rating, reviewed_on, escalation, escalated_at, imported_by_type, imported_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, '2026-11-01', $7, CASE WHEN $7 = 'none' THEN NULL ELSE now() END, 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId, world.locationId, hash, rating, escalation],
      );
    expect(await insert(5, 'open', 'b'.repeat(64))).toBe('reviews_negative_escalated');
    expect(await insert(3, 'none', 'c'.repeat(64))).toBe('reviews_negative_escalated');
    expect(await insert(6, 'none', 'd'.repeat(64))).toBe('reviews_rating_range');
    expect(await insert(5, 'none', 'NOT-A-HASH')).toBe('reviews_external_hash_format');
    expect(await insert(2, 'open', HASH)).toBe('reviews_location_hash_key');
  });

  it('lets the application change only a review’s escalation, never its content', async () => {
    const world = await seeded();
    await expect(
      asApp(world, (trx) => sql`UPDATE local_search.reviews SET body = 'edited'`.execute(trx)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApp(world, (trx) => sql`UPDATE local_search.reviews SET rating = 5`.execute(trx)),
    ).rejects.toThrow(/permission denied/);
    // Resolving needs who and when together.
    await expect(
      asApp(world, (trx) =>
        sql`UPDATE local_search.reviews SET escalation = 'resolved'`.execute(trx),
      ),
    ).rejects.toThrow(/reviews_resolution_consistent/);
    const updated = await asApp(world, (trx) =>
      sql`UPDATE local_search.reviews SET escalation = 'resolved', resolved_by = ${world.userId}, resolved_at = now()`.execute(
        trx,
      ),
    );
    expect(updated.numAffectedRows).toBe(1n);
  });
});

describe('replies and requests', () => {
  it('keeps one live reply per review and ties each status to its facts', async () => {
    const world = await seeded();
    const insert = (status: string) =>
      failure(
        `INSERT INTO local_search.review_replies (id, tenant_id, brand_id, review_id, body, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, 'ขออภัยค่ะ', $5, 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId, world.reviewId, status],
      );
    expect(await insert('pending_approval')).toBe('review_replies_submitted_has_approval');
    expect(await insert('draft')).toBeUndefined();
    expect(await insert('draft')).toBe('review_replies_one_live_per_review');
  });

  it('holds pseudonymous contact references only, and one request per trigger', async () => {
    const world = await seeded();
    const insert = (kind: string, ref: string, trigger: string, triggerRef: string | null) =>
      failure(
        `INSERT INTO local_search.review_requests (id, tenant_id, brand_id, contact_kind, contact_ref, trigger_kind, trigger_ref, channel, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'line', 'system', 's')`,
        [ids.next(), world.tenantId, world.brandId, kind, ref, trigger, triggerRef],
      );
    expect(await insert('booking_customer', 'Somchai', 'manual', null)).toBe(
      'review_requests_contact_ref_format',
    );
    expect(await insert('external', '081 234 5678', 'manual', null)).toBe(
      'review_requests_contact_ref_format',
    );
    expect(await insert('external', 'INV-1', 'manual', ids.next())).toBe(
      'review_requests_trigger_ref_valid',
    );
    const booking = ids.next();
    expect(
      await insert('booking_customer', ids.next(), 'booking_completed', booking),
    ).toBeUndefined();
    expect(await insert('booking_customer', ids.next(), 'booking_completed', booking)).toBe(
      'review_requests_trigger_key',
    );
    expect(
      await failure(
        `INSERT INTO local_search.review_requests (id, tenant_id, brand_id, contact_kind, contact_ref, trigger_kind, channel, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'external', 'INV-2', 'manual', 'line', 'skipped', 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId],
      ),
    ).toBe('review_requests_skip_reason_valid');
  });
});

describe('area pages and fact checks', () => {
  it('needs research keywords for an area page and keeps it append-only', async () => {
    const world = await seeded();
    const itemId = ids.next();
    await admin((client) =>
      client.query(
        `INSERT INTO content.items (id, tenant_id, brand_id, format, channel, audience, language, title, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'blog_post', 'website', 'b2c', 'th', 'Area', 'idea', 'user', 'u')`,
        [itemId, world.tenantId, world.brandId],
      ),
    );
    const insert = (key: string, keywords: string[]) =>
      failure(
        `INSERT INTO local_search.area_pages (id, tenant_id, brand_id, area, area_key, keywords, content_item_id, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'ลำปาง', $4, $5, $6, 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId, key, keywords, itemId],
      );
    expect(await insert('ลำปาง', [])).toBe('area_pages_keywords_valid');
    expect(await insert('ลำปาง', ['โซลาร์ ลำปาง'])).toBeUndefined();
    expect(await insert('ลำปาง', ['โซลาร์ ลำปาง'])).toBe('area_pages_one_per_area');
    await expect(
      asApp(world, (trx) => sql`UPDATE local_search.area_pages SET area = 'x'`.execute(trx)),
    ).rejects.toThrow(/permission denied/);
  });

  it('pairs a wrong answer with its fix and an accurate one with no action', async () => {
    const world = await seeded();
    const insert = (verdict: string, fix: string | null, target: string | null, status: string) =>
      failure(
        `INSERT INTO local_search.geo_fact_checks (id, tenant_id, brand_id, assistant, observed_on, question, answer_excerpt, topic, profile_fact, verdict, proposed_fix, fix_target, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'gemini', '2026-12-01', 'Q', 'A', 'price', 'P', $4, $5, $6, $7, 'user', 'u')`,
        [ids.next(), world.tenantId, world.brandId, verdict, fix, target, status],
      );
    expect(await insert('inaccurate', null, null, 'open')).toBe('geo_fact_checks_fix_valid');
    expect(await insert('accurate', null, null, 'open')).toBe(
      'geo_fact_checks_status_fits_verdict',
    );
    expect(await insert('outdated', 'Fix it', 'website', 'open')).toBeUndefined();
    expect(await insert('accurate', null, null, 'no_action')).toBeUndefined();
    await expect(
      asApp(world, (trx) => sql`DELETE FROM local_search.geo_fact_checks`.execute(trx)),
    ).rejects.toThrow(/permission denied/);
  });
});
