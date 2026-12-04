/** The Local Search engine's use cases against PostgreSQL 17: RLS, constraints, audit, outbox. */
import { verifyAuditChain } from '@agency-os/audit';
import { withAccessScope, type Database } from '@agency-os/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocationId, ReviewId } from '../src/domain/ids.js';
import {
  admin,
  appDatabase,
  approvalRows,
  auditRows,
  EMPTY_GEO,
  harness,
  ids,
  newWorld,
  outboxRows,
  type Harness,
  type World,
} from './support.js';

let db: Database;
let h: Harness;

beforeAll(() => {
  db = appDatabase('local-search-tests');
  h = harness(db);
});

afterAll(async () => {
  await db.destroy();
});

const ref = (world: World) => ({ tenantId: world.tenantId, brandId: world.brandId });
const cmd = (world: World) => ({ ...ref(world), userId: world.userId });

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

const REVIEW_URL = 'https://g.page/r/CaBcDeFgHiJkLmNo/review';

async function location(world: World, overrides: Record<string, unknown> = {}) {
  return value(
    await h.service.recordLocation({
      ...cmd(world),
      location: {
        placeId: `ChIJ${ids.next().replaceAll('-', '').slice(0, 20)}`,
        mapsUrl: 'https://maps.google.com/?cid=1234567890',
        reviewUrl: REVIEW_URL,
        name: 'Lampang Sun Co.',
        address: '99 ถนนพหลโยธิน ลำปาง',
        categories: ['ผู้ติดตั้งระบบโซลาร์', 'ผู้รับเหมาไฟฟ้า'],
        hours: [
          { day: 'mon', opens: '08:30', closes: '17:30' },
          { day: 'sat', opens: '09:00', closes: '12:00' },
        ],
        verified: true,
        managerAccess: true,
        ...overrides,
      },
    }),
  );
}

const CSV = [
  'review_id,reviewer,rating,date,text,owner_reply',
  'r-1,Somchai Jaidee,5,2026-11-20,"ทีม Somchai ติดตั้งเรียบร้อย โทร 081-234-5678 ได้เลย",',
  'r-2,Malee P.,2,2026-11-21,"รอคิวนานมาก ติดต่อ malee@example.com",yes',
  'r-3,Anon,1,2026-11-22,,',
  'r-4,Preecha,4,2026-11-23,"ดีครับ",no',
].join('\n');

async function imported(world: World, csv = CSV) {
  const listing = await location(world);
  const result = value(
    await h.service.importReviews({ ...cmd(world), locationId: listing.id, csv }),
  );
  return { listing, result };
}

const NEGATIVE_REPLY =
  'ขออภัยในความล่าช้าค่ะ เราอยากช่วยแก้ไขให้ รบกวนติดต่อทีมงานทางไลน์ของร้านเพื่อคุยรายละเอียดนะคะ';

function reviewOf(reviews: readonly { id: ReviewId; rating: number }[], rating: number): ReviewId {
  const found = reviews.find((review) => review.rating === rating);
  if (found === undefined) throw new Error(`no ${String(rating)}-star review`);
  return found.id;
}

describe('listings and ratings', () => {
  it('records a listing, refuses the same place twice and updates it', async () => {
    const world = await newWorld();
    const listing = await location(world, { verified: false, managerAccess: false });
    expect(listing).toMatchObject({
      name: 'Lampang Sun Co.',
      categories: ['ผู้ติดตั้งระบบโซลาร์', 'ผู้รับเหมาไฟฟ้า'],
      hours: [
        { day: 'mon', opens: '08:30', closes: '17:30' },
        { day: 'sat', opens: '09:00', closes: '12:00' },
      ],
      verified: false,
      createdBy: { type: 'user', id: world.userId },
    });
    expect(
      await h.service.recordLocation({
        ...cmd(world),
        location: { placeId: listing.placeId, name: 'Again' },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'location_exists' } },
    });
    const updated = value(
      await h.service.updateLocation({
        ...cmd(world),
        locationId: listing.id,
        location: {
          placeId: listing.placeId,
          name: 'Lampang Sun',
          verified: true,
          managerAccess: true,
        },
      }),
    );
    expect(updated).toMatchObject({
      name: 'Lampang Sun',
      verified: true,
      hours: [],
      categories: [],
    });
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(listing.updatedAt.getTime());
    expect(await h.service.listingFacts(ref(world))).toEqual({
      locations: 1,
      managerAccess: 1,
      verified: 1,
    });
    const actions = (await auditRows(world.tenantId)).map((row) => row.action);
    expect(actions).toEqual(['local_search.location_recorded', 'local_search.location_updated']);
  });

  it('refuses invalid input, an unknown listing and a place another listing holds', async () => {
    const world = await newWorld();
    expect(
      await h.service.recordLocation({ ...cmd(world), location: { name: 'No place' } }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await h.service.updateLocation({
        ...cmd(world),
        locationId: ids.next<'LocationId'>(),
        location: { mapsUrl: 'https://maps.google.com/?cid=1', name: 'X' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await h.service.updateLocation({
        ...cmd(world),
        locationId: ids.next<'LocationId'>(),
        location: { name: '' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    const first = await location(world);
    const second = await location(world);
    expect(
      await h.service.updateLocation({
        ...cmd(world),
        locationId: second.id,
        location: { placeId: first.placeId, name: 'Clash' },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'location_exists' } },
    });
  });

  it('keeps one rating snapshot per listing and day and shows the newest per listing', async () => {
    const world = await newWorld();
    const listing = await location(world);
    const other = await location(world);
    const snapshot = (locationId: LocationId, capturedOn: string, rating: number) =>
      h.service.recordRatingSnapshot({
        ...cmd(world),
        locationId,
        snapshot: { capturedOn, rating, reviewCount: 40 },
      });
    expect(value(await snapshot(listing.id, '2026-11-01', 4.6))).toMatchObject({
      capturedOn: '2026-11-01',
      ratingX100: 460,
      reviewCount: 40,
      source: 'manual',
    });
    value(await snapshot(listing.id, '2026-12-01', 4.7));
    value(await snapshot(other.id, '2026-11-15', 3.9));
    expect(await snapshot(listing.id, '2026-12-01', 4.8)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'snapshot_exists' } },
    });
    expect(await snapshot(listing.id, '2030-01-01', 4.8)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(await snapshot(ids.next<'LocationId'>(), '2026-12-01', 4.8)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const history = value(await h.service.listRatingSnapshots(ref(world), listing.id));
    expect(history.map((row) => row.capturedOn)).toEqual(['2026-12-01', '2026-11-01']);
    expect(await h.service.listRatingSnapshots(ref(world), ids.next<'LocationId'>())).toMatchObject(
      {
        ok: false,
        error: { code: 'NOT_FOUND' },
      },
    );
    const overview = value(await h.service.overview(ref(world)));
    expect(overview.gbp).toEqual({ state: 'not_configured', reason: 'gbp_not_configured' });
    expect(
      Object.fromEntries(
        overview.locations.map((row) => [row.id, row.latestRating?.ratingX100 ?? null]),
      ),
    ).toEqual({ [listing.id]: 470, [other.id]: 390 });
    expect(overview.reviews).toEqual({
      total: 0,
      averageX100: null,
      negative: 0,
      openEscalations: 0,
    });
  });

  it('refuses a GBP sync until API access and answers NOT_FOUND for a brand the tenant lacks', async () => {
    const world = await newWorld();
    expect(await h.service.syncFromGbp(ref(world))).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'gbp_not_configured' } },
    });
    const missing = { tenantId: world.tenantId, brandId: ids.next<'BrandId'>() };
    h.stub(missing.brandId).model = null;
    expect(await h.service.overview(missing)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await h.service.syncFromGbp(missing)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await h.service.listReviews(missing, {}, { limit: 10 })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await h.service.geo(missing)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.service.generateAreaPages({ ...missing, userId: world.userId })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    // A listing for a brand the tenant does not have breaks the foreign key.
    expect(
      await h.service.recordLocation({
        ...missing,
        userId: world.userId,
        location: { mapsUrl: 'https://maps.google.com/?cid=9', name: 'Ghost' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('reviews', () => {
  it('imports de-identified reviews, escalates 1–3 stars at once and dedupes a re-import', async () => {
    const world = await newWorld();
    const { listing, result } = await imported(world);
    expect(result).toMatchObject({ received: 4, imported: 4, duplicates: 0, escalated: 2 });
    const byRating = Object.fromEntries(result.reviews.map((review) => [review.rating, review]));
    expect(byRating[5]).toMatchObject({
      reviewedOn: '2026-11-20',
      escalation: 'none',
      escalatedAt: null,
      ownerReplied: false,
    });
    expect(byRating[5]?.body).not.toContain('Somchai');
    expect(byRating[5]?.body).not.toContain('081');
    expect(byRating[5]?.redactedItems).toBeGreaterThanOrEqual(2);
    expect(byRating[2]).toMatchObject({ escalation: 'open', ownerReplied: true });
    expect(byRating[2]?.body).not.toContain('malee@example.com');
    expect(byRating[1]).toMatchObject({ body: null, escalation: 'open' });
    expect(byRating[4]).toMatchObject({ ownerReplied: false });
    const stored = await admin(async (client) => {
      const rows = await client.query<{ body: string | null }>(
        'SELECT body FROM local_search.reviews WHERE tenant_id = $1',
        [world.tenantId],
      );
      return rows.rows.map((row) => row.body ?? '').join('\n');
    });
    expect(stored).not.toMatch(/Somchai|Malee|081-234-5678|malee@example\.com/);

    const again = value(
      await h.service.importReviews({ ...cmd(world), locationId: listing.id, csv: CSV }),
    );
    expect(again).toMatchObject({
      received: 4,
      imported: 0,
      duplicates: 4,
      escalated: 0,
      reviews: [],
    });

    const events = await outboxRows(world.tenantId);
    expect(
      events.filter((e) => e.event_type === 'local_search.negative_review_escalated'),
    ).toHaveLength(2);
    expect(events[0]?.payload).toMatchObject({ brandId: world.brandId, locationId: listing.id });
    expect(Object.keys(events[0]?.payload ?? {}).sort()).toEqual([
      'brandId',
      'locationId',
      'rating',
      'reviewId',
    ]);
    const audits = (await auditRows(world.tenantId)).filter(
      (row) => row.action === 'local_search.reviews_imported',
    );
    expect(audits.map((row) => row.metadata)).toEqual([
      { received: 4, imported: 4, duplicates: 0, escalated: 2 },
      { received: 4, imported: 0, duplicates: 4, escalated: 0 },
    ]);
    expect(value(await h.service.overview(ref(world))).reviews).toEqual({
      total: 4,
      averageX100: 300,
      negative: 2,
      openEscalations: 2,
    });
  });

  it('refuses a bad export whole, and an unknown listing', async () => {
    const world = await newWorld();
    const listing = await location(world);
    expect(
      await h.service.importReviews({
        ...cmd(world),
        locationId: listing.id,
        csv: 'rating,date\n5,2026-11-01\nseven,2026-11-02',
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED', details: { row: 3 } } });
    expect(
      await h.service.importReviews({
        ...cmd(world),
        locationId: ids.next<'LocationId'>(),
        csv: 'rating,date\n5,2026-11-01',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(value(await h.service.listReviews(ref(world), {}, { limit: 10 })).items).toEqual([]);
  });

  it('lists reviews by escalation, stars and listing with keyset pages, and resolves escalations', async () => {
    const world = await newWorld();
    const { listing, result } = await imported(world);
    const negative = value(
      await h.service.listReviews(ref(world), { escalation: 'open', maxRating: 3 }, { limit: 1 }),
    );
    expect(negative.items).toHaveLength(1);
    expect(negative.nextAfter).toBe(negative.items[0]?.id);
    const rest = value(
      await h.service.listReviews(
        ref(world),
        { escalation: 'open', locationId: listing.id },
        { limit: 5, after: negative.nextAfter },
      ),
    );
    expect(rest.items).toHaveLength(1);
    expect(rest.nextAfter).toBeUndefined();

    const twoStar = reviewOf(result.reviews, 2);
    const resolved = value(
      await h.service.resolveEscalation({
        ...cmd(world),
        reviewId: twoStar,
        note: 'โทรคุยกับลูกค้าแล้ว นัดเข้าตรวจหน้างานใหม่',
      }),
    );
    expect(resolved).toMatchObject({
      escalation: 'resolved',
      resolvedBy: world.userId,
      resolutionNote: 'โทรคุยกับลูกค้าแล้ว นัดเข้าตรวจหน้างานใหม่',
    });
    expect(
      await h.service.resolveEscalation({ ...cmd(world), reviewId: twoStar, note: '' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await h.service.resolveEscalation({
        ...cmd(world),
        reviewId: reviewOf(result.reviews, 5),
        note: '',
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await h.service.resolveEscalation({
        ...cmd(world),
        reviewId: ids.next<'ReviewId'>(),
        note: '',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(value(await h.service.getReview(ref(world), twoStar)).escalation).toBe('resolved');
    expect(await h.service.getReview(ref(world), ids.next<'ReviewId'>())).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });
});

describe('review replies', () => {
  it('drafts, edits, submits, approves and marks a reply posted, with an approval request', async () => {
    const world = await newWorld();
    const { result } = await imported(world);
    const reviewId = reviewOf(result.reviews, 2);
    expect(
      await h.service.draftReply({ ...cmd(world), reviewId, body: 'ขอบคุณที่รีวิวค่ะ' }),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        details: { rules: ['missing_apology', 'missing_offline_contact'] },
      },
    });
    expect(
      await h.service.draftReply({
        ...cmd(world),
        reviewId,
        body: `${NEGATIVE_REPLY} บริการเราดีที่สุดในประเทศ`,
      }),
    ).toMatchObject({
      ok: false,
      error: { details: { rules: ['prohibited_claim'], phrases: ['ดีที่สุดในประเทศ'] } },
    });
    const draft = value(
      await h.service.draftReply({ ...cmd(world), reviewId, body: NEGATIVE_REPLY }),
    );
    expect(draft).toMatchObject({ status: 'draft', approvalId: null, reviewId });
    expect(
      await h.service.draftReply({ ...cmd(world), reviewId, body: NEGATIVE_REPLY }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'reply_exists' } },
    });

    const edited = value(
      await h.service.updateReply({
        ...cmd(world),
        replyId: draft.id,
        body: `${NEGATIVE_REPLY}\nทีมงาน Lampang Sun`,
      }),
    );
    expect(edited.body).toContain('\nทีมงาน');
    expect(
      await h.service.updateReply({ ...cmd(world), replyId: draft.id, body: 'สวัสดี' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    const submitted = value(await h.service.submitReply({ ...cmd(world), replyId: draft.id }));
    expect(submitted.status).toBe('pending_approval');
    expect(submitted.approvalId).not.toBeNull();
    expect(await approvalRows(world.tenantId)).toEqual([
      {
        kind: 'local_search.review_reply',
        status: 'pending',
        payload: { brandId: world.brandId, replyId: draft.id, reviewId, rating: 2 },
      },
    ]);
    expect(
      await h.service.updateReply({ ...cmd(world), replyId: draft.id, body: NEGATIVE_REPLY }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await h.service.submitReply({ ...cmd(world), replyId: draft.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(await h.service.markReplyPosted({ ...cmd(world), replyId: draft.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });

    const approved = value(
      await h.service.decideReply({
        ...cmd(world),
        replyId: draft.id,
        decision: 'approve',
        note: 'โอเค',
      }),
    );
    expect(approved).toMatchObject({
      status: 'approved',
      decidedBy: world.userId,
      decisionNote: 'โอเค',
    });
    expect(
      await h.service.decideReply({ ...cmd(world), replyId: draft.id, decision: 'approve' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const posted = value(await h.service.markReplyPosted({ ...cmd(world), replyId: draft.id }));
    expect(posted).toMatchObject({ status: 'posted', doneBy: world.userId });

    expect(value(await h.service.getReply(ref(world), draft.id)).status).toBe('posted');
    expect(
      value(await h.service.listReplies(ref(world), { status: 'posted', reviewId }, { limit: 5 }))
        .items,
    ).toHaveLength(1);
    expect(
      value(await h.service.listReplies(ref(world), {}, { limit: 5, after: draft.id })).items,
    ).toEqual([]);
    const actions = (await auditRows(world.tenantId)).map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'local_search.reply_drafted',
        'local_search.reply_updated',
        'local_search.reply_submitted',
        'local_search.reply_approved',
        'local_search.reply_posted',
      ]),
    );
    const chain = await withAccessScope(db, { tenantId: world.tenantId }, (trx) =>
      verifyAuditChain(trx, world.tenantId),
    );
    expect(chain).toMatchObject({ ok: true });
  });

  it('makes room for a new draft after a rejection', async () => {
    const world = await newWorld();
    const { result } = await imported(world);
    const reviewId = reviewOf(result.reviews, 5);
    const first = value(
      await h.service.draftReply({ ...cmd(world), reviewId, body: 'ขอบคุณมากค่ะ ดีใจที่ประทับใจทีมงาน' }),
    );
    value(await h.service.submitReply({ ...cmd(world), replyId: first.id }));
    const rejected = value(
      await h.service.decideReply({
        ...cmd(world),
        replyId: first.id,
        decision: 'reject',
        note: 'ขอเพิ่มชื่อทีม',
      }),
    );
    expect(rejected.status).toBe('rejected');
    expect(
      await h.service.decideReply({
        ...cmd(world),
        replyId: first.id,
        decision: 'approve',
        note: 'x'.repeat(2_001),
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const second = value(
      await h.service.draftReply({
        ...cmd(world),
        reviewId,
        body: 'ขอบคุณมากค่ะ ทีมช่างดีใจที่ได้ดูแลค่ะ',
      }),
    );
    expect(second.status).toBe('draft');
    expect(await approvalRows(world.tenantId)).toMatchObject([{ status: 'rejected' }]);
  });

  it('answers NOT_FOUND for an unknown review or reply', async () => {
    const world = await newWorld();
    const missingReply = ids.next<'ReviewReplyId'>();
    expect(
      await h.service.draftReply({
        ...cmd(world),
        reviewId: ids.next<'ReviewId'>(),
        body: 'ขอบคุณ',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    for (const call of [
      () => h.service.submitReply({ ...cmd(world), replyId: missingReply }),
      () => h.service.decideReply({ ...cmd(world), replyId: missingReply, decision: 'reject' }),
      () => h.service.markReplyPosted({ ...cmd(world), replyId: missingReply }),
      () => h.service.updateReply({ ...cmd(world), replyId: missingReply, body: 'ขอบคุณ' }),
      () => h.service.getReply(ref(world), missingReply),
    ]) {
      expect(await call()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
  });

  it('re-checks the reply rules on submit when the brand’s claims changed', async () => {
    const world = await newWorld();
    const { result } = await imported(world);
    const reply = value(
      await h.service.draftReply({
        ...cmd(world),
        reviewId: reviewOf(result.reviews, 4),
        body: 'ขอบคุณค่ะ ระบบของเราประหยัดไฟสุดคุ้ม',
      }),
    );
    h.stub(world.brandId).profile = { serviceAreas: [], prohibitedClaims: ['สุดคุ้ม'] };
    expect(await h.service.submitReply({ ...cmd(world), replyId: reply.id })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { rules: ['prohibited_claim'] } },
    });
  });
});

describe('review requests', () => {
  const contact = () => ({ kind: 'booking_customer', ref: ids.next() });

  it('opens a manual request with the listing’s review link and applies the frequency cap', async () => {
    const own = harness(db);
    const world = await newWorld();
    const listing = value(
      await own.service.recordLocation({
        ...cmd(world),
        location: {
          mapsUrl: 'https://maps.google.com/?cid=42',
          reviewUrl: REVIEW_URL,
          name: 'Sonora',
        },
      }),
    );
    const who = { kind: 'external', ref: 'INV-2026-0042' };
    const request = value(
      await own.service.createRequest({
        ...cmd(world),
        request: { contact: who, channel: 'line' },
      }),
    );
    expect(request).toMatchObject({
      status: 'draft',
      trigger: 'manual',
      triggerRef: null,
      locationId: listing.id,
      contact: who,
    });
    expect(request.message).toContain(REVIEW_URL);
    expect(
      await own.service.createRequest({ ...cmd(world), request: { contact: who, channel: 'sms' } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'frequency_cap' } },
    });
    own.clock.advance(181 * 86_400_000);
    expect(
      value(
        await own.service.createRequest({
          ...cmd(world),
          request: {
            contact: who,
            channel: 'email',
            message: 'ขอบคุณที่ใช้บริการค่ะ',
            locationId: listing.id,
          },
        }),
      ).message,
    ).toBe('ขอบคุณที่ใช้บริการค่ะ');
  });

  it('refuses invalid manual requests', async () => {
    const world = await newWorld();
    const bad = [
      { contact: { kind: 'phone', ref: 'x' }, channel: 'line' },
      { contact: { kind: 'external', ref: '0812345678' }, channel: 'line' },
      { contact: contact(), channel: 'fax' },
      { contact: contact(), channel: 'line', message: 'รีวิว 5 ดาวรับส่วนลด 10%' },
    ];
    for (const request of bad) {
      expect(await h.service.createRequest({ ...cmd(world), request })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
    expect(
      await h.service.createRequest({
        ...cmd(world),
        request: { contact: contact(), channel: 'line', locationId: ids.next<'LocationId'>() },
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('opens requests by playbook: booking completed, deal won, by hand for everyone else', async () => {
    const world = await newWorld();
    const trigger = (overrides: Record<string, unknown> = {}) =>
      h.service.openTriggeredRequest({
        ...ref(world),
        trigger: 'booking_completed',
        triggerRef: ids.next(),
        contact: contact(),
        ...overrides,
      });
    // A legacy brand (no business model) runs the booking playbook.
    const opened = value(await trigger());
    expect(opened.outcome).toBe('opened');
    expect(value(await trigger({ trigger: 'deal_won' })).outcome).toBe('not_in_playbook');

    const sameRef = ids.next();
    const who = contact();
    const first = value(await trigger({ triggerRef: sameRef, contact: who }));
    const again = value(await trigger({ triggerRef: sameRef, contact: who }));
    expect(again.outcome).toBe('duplicate');
    expect('request' in again && 'request' in first && again.request.id === first.request.id).toBe(
      true,
    );
    const capped = value(await trigger({ contact: who }));
    expect(capped).toMatchObject({
      outcome: 'skipped',
      request: { status: 'skipped', skipReason: 'frequency_cap', message: null },
    });

    h.stub(world.brandId).model = {
      businessModel: 'quote_project',
      claimPacks: ['financial_return'],
    };
    expect(
      value(
        await trigger({
          trigger: 'deal_won',
          contact: { kind: 'pipeline_account', ref: ids.next() },
        }),
      ),
    ).toMatchObject({
      outcome: 'opened',
      request: { trigger: 'deal_won', createdBy: { type: 'system' } },
    });
    expect(value(await trigger()).outcome).toBe('not_in_playbook');
    h.stub(world.brandId).model = { businessModel: 'ecommerce', claimPacks: [] };
    expect(value(await trigger()).outcome).toBe('not_in_playbook');
    h.stub(world.brandId).model = null;
    expect(value(await trigger()).outcome).toBe('brand_missing');
    expect(
      await trigger({ contact: { kind: 'booking_customer', ref: 'not-a-uuid' } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    h.stub(world.brandId).model = { businessModel: null, claimPacks: [] };

    const actions = (await auditRows(world.tenantId)).map((row) => [row.action, row.actor_type]);
    expect(actions).toContainEqual(['local_search.review_request_skipped', 'system']);
    expect(actions).toContainEqual(['local_search.review_request_opened', 'system']);
  });

  it('needs a message before submitting, then goes through approval and is marked sent', async () => {
    const world = await newWorld();
    // No listing yet: the triggered draft has no message.
    const opened = value(
      await h.service.openTriggeredRequest({
        ...ref(world),
        trigger: 'booking_completed',
        triggerRef: ids.next(),
        contact: contact(),
      }),
    );
    if (!('request' in opened)) throw new Error('expected a request');
    const id = opened.request.id;
    expect(opened.request.message).toBeNull();
    expect(await h.service.submitRequest({ ...cmd(world), requestId: id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'message_missing' } },
    });
    expect(
      await h.service.updateRequest({ ...cmd(world), requestId: id, changes: { channel: 'fax' } }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await h.service.updateRequest({
        ...cmd(world),
        requestId: id,
        changes: { message: 'ถ้าพอใจฝากรีวิวด้วยนะคะ' },
      }),
    ).toMatchObject({ ok: false, error: { details: { rules: ['review_gating'] } } });
    const updated = value(
      await h.service.updateRequest({
        ...cmd(world),
        requestId: id,
        changes: { message: 'ขอบคุณที่ใช้บริการค่ะ ฝากเล่าประสบการณ์บน Google ได้นะคะ', channel: 'sms' },
      }),
    );
    expect(updated).toMatchObject({ channel: 'sms', status: 'draft' });
    const submitted = value(await h.service.submitRequest({ ...cmd(world), requestId: id }));
    expect(submitted.status).toBe('pending_approval');
    expect(await approvalRows(world.tenantId)).toMatchObject([
      {
        kind: 'local_search.review_request',
        payload: { trigger: 'booking_completed', channel: 'sms' },
      },
    ]);
    expect(
      await h.service.updateRequest({ ...cmd(world), requestId: id, changes: {} }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await h.service.markRequestSent({ ...cmd(world), requestId: id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    value(await h.service.decideRequest({ ...cmd(world), requestId: id, decision: 'approve' }));
    expect(
      await h.service.decideRequest({ ...cmd(world), requestId: id, decision: 'reject' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const sent = value(await h.service.markRequestSent({ ...cmd(world), requestId: id }));
    expect(sent).toMatchObject({ status: 'sent', doneBy: world.userId });
    expect(await h.service.submitRequest({ ...cmd(world), requestId: id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });

    const page = value(await h.service.listRequests(ref(world), { status: 'sent' }, { limit: 5 }));
    expect(page.items.map((row) => row.id)).toEqual([id]);
    expect(
      value(await h.service.listRequests(ref(world), {}, { limit: 5, after: id })).items,
    ).toEqual([]);
    expect(value(await h.service.getRequest(ref(world), id)).status).toBe('sent');
  });

  it('rejects a request and refuses unknown ids', async () => {
    const world = await newWorld();
    await location(world);
    const request = value(
      await h.service.createRequest({
        ...cmd(world),
        request: { contact: contact(), channel: 'in_person' },
      }),
    );
    value(await h.service.submitRequest({ ...cmd(world), requestId: request.id }));
    expect(
      value(
        await h.service.decideRequest({
          ...cmd(world),
          requestId: request.id,
          decision: 'reject',
          note: 'ลูกค้ารายนี้ไม่สะดวก',
        }),
      ),
    ).toMatchObject({ status: 'rejected', decisionNote: 'ลูกค้ารายนี้ไม่สะดวก' });
    const missing = ids.next<'ReviewRequestId'>();
    for (const call of [
      () => h.service.submitRequest({ ...cmd(world), requestId: missing }),
      () => h.service.decideRequest({ ...cmd(world), requestId: missing, decision: 'approve' }),
      () => h.service.markRequestSent({ ...cmd(world), requestId: missing }),
      () => h.service.updateRequest({ ...cmd(world), requestId: missing, changes: {} }),
      () => h.service.getRequest(ref(world), missing),
    ]) {
      expect(await call()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
  });
});

describe('area pages', () => {
  it('sends one idea per searched-for area, skips the rest and never plans an area twice', async () => {
    const world = await newWorld();
    const stub = h.stub(world.brandId);
    stub.model = { businessModel: 'quote_project', claimPacks: ['financial_return'] };
    stub.profile = {
      serviceAreas: ['ลำปาง', 'จังหวัดลำปาง', 'เชียงใหม่', 'อำเภอเกาะคา'],
      prohibitedClaims: [],
    };
    stub.keywords = ['ติดตั้งโซลาร์เซลล์ ลำปาง', 'โซลาร์รูฟท็อป ลำปาง ราคา', 'โซลาร์ เกาะคา'];
    const run = value(await h.service.generateAreaPages(cmd(world)));
    expect(run.created.map((page) => [page.area, page.keywords])).toEqual([
      ['ลำปาง', ['ติดตั้งโซลาร์เซลล์ ลำปาง', 'โซลาร์รูฟท็อป ลำปาง ราคา']],
      ['อำเภอเกาะคา', ['โซลาร์ เกาะคา']],
    ]);
    expect(run.skipped).toEqual([{ area: 'เชียงใหม่', reason: 'no_keyword' }]);
    expect(h.ideas.at(-2)).toMatchObject({ audience: 'b2c', goal: 'quote_request' });
    const items = await admin(async (client) => {
      const rows = await client.query<{ status: string; channel: string }>(
        'SELECT status, channel FROM content.items WHERE tenant_id = $1',
        [world.tenantId],
      );
      return rows.rows;
    });
    expect(items).toEqual([
      { status: 'idea', channel: 'website' },
      { status: 'idea', channel: 'website' },
    ]);

    const rerun = value(await h.service.generateAreaPages(cmd(world)));
    expect(rerun.created).toEqual([]);
    expect(rerun.skipped).toEqual([
      { area: 'ลำปาง', reason: 'already_planned' },
      { area: 'เชียงใหม่', reason: 'no_keyword' },
      { area: 'อำเภอเกาะคา', reason: 'already_planned' },
    ]);
    expect(value(await h.service.listAreaPages(ref(world))).map((page) => page.areaKey)).toEqual([
      'ลำปาง',
      'เกาะคา',
    ]);
    expect(
      (await auditRows(world.tenantId)).filter(
        (row) => row.action === 'local_search.area_page_planned',
      ),
    ).toHaveLength(2);
  });

  it('needs an approved profile and stops when the Content Engine refuses', async () => {
    const world = await newWorld();
    const stub = h.stub(world.brandId);
    stub.profile = null;
    expect(await h.service.generateAreaPages(cmd(world))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'profile_not_approved' } },
    });
    stub.profile = { serviceAreas: ['ลำปาง'], prohibitedClaims: [] };
    stub.keywords = ['ซาวด์บาธ ลำปาง'];
    stub.contentFails = true;
    expect(await h.service.generateAreaPages(cmd(world))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(value(await h.service.listAreaPages(ref(world)))).toEqual([]);
  });
});

describe('GEO fact checks', () => {
  const observationId = ids.next();
  const check = (overrides: Record<string, unknown> = {}) => ({
    assistant: 'chatgpt',
    observedOn: '2026-12-01',
    question: 'ติดตั้งโซลาร์ที่ลำปางเจ้าไหนดี',
    answerExcerpt: 'Lampang Sun ราคาเริ่ม 50,000 บาท ติดต่อ 081-234-5678',
    topic: 'price',
    profileFact: 'ระบบ 3 kW เริ่มต้น 99,000 บาท (ประมาณการ)',
    verdict: 'inaccurate',
    proposedFix: 'เพิ่มหน้าราคาบนเว็บไซต์และใน Google Business Profile',
    fixTarget: 'website',
    ...overrides,
  });

  it('records fact checks against the research GEO baseline and resolves the open ones', async () => {
    const world = await newWorld();
    h.stub(world.brandId).geo = {
      ...EMPTY_GEO,
      baseline: { capturedOn: '2026-11-01', mentionRate: 0.25, shareOfVoice: 0.1 },
      observations: [
        {
          id: observationId,
          question: 'ติดตั้งโซลาร์ที่ลำปางเจ้าไหนดี',
          assistant: 'chatgpt',
          observedOn: '2026-12-01',
          brandMentioned: true,
        },
      ],
    };
    const wrong = value(
      await h.service.recordFactCheck({ ...cmd(world), check: check({ observationId }) }),
    );
    expect(wrong).toMatchObject({ status: 'open', observationId, fixTarget: 'website' });
    expect(wrong.answerExcerpt).not.toContain('081-234-5678');
    const right = value(
      await h.service.recordFactCheck({
        ...cmd(world),
        check: check({ verdict: 'accurate', proposedFix: null, fixTarget: null, topic: 'area' }),
      }),
    );
    expect(right).toMatchObject({ status: 'no_action', proposedFix: null });
    expect(
      await h.service.recordFactCheck({
        ...cmd(world),
        check: check({ observationId: ids.next() }),
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await h.service.recordFactCheck({ ...cmd(world), check: check({ verdict: 'wrong' }) }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    const view = value(await h.service.geo(ref(world)));
    expect(view.research.baseline?.mentionRate).toBe(0.25);
    expect(view.factChecks.map((row) => row.id)).toEqual([right.id, wrong.id]);
    expect(view.open).toBe(1);

    const fixed = value(
      await h.service.resolveFactCheck({
        ...cmd(world),
        factCheckId: wrong.id,
        note: 'เพิ่มหน้าราคาแล้ว',
      }),
    );
    expect(fixed).toMatchObject({
      status: 'fixed',
      resolvedBy: world.userId,
      resolutionNote: 'เพิ่มหน้าราคาแล้ว',
    });
    expect(
      await h.service.resolveFactCheck({ ...cmd(world), factCheckId: right.id, note: '' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await h.service.resolveFactCheck({
        ...cmd(world),
        factCheckId: ids.next<'GeoFactCheckId'>(),
        note: '',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const open = value(
      await h.service.listFactChecks(ref(world), { status: 'open' }, { limit: 5 }),
    );
    expect(open.items).toEqual([]);
    const all = value(await h.service.listFactChecks(ref(world), {}, { limit: 1 }));
    expect(all.nextAfter).toBe(wrong.id);
    expect(
      value(await h.service.listFactChecks(ref(world), {}, { limit: 1, after: all.nextAfter }))
        .items,
    ).toHaveLength(1);
    expect(value(await h.service.geo(ref(world))).open).toBe(0);
  });
});

describe('tenant scoping', () => {
  it('never shows or changes another tenant’s listings, reviews or replies', async () => {
    const owner = await newWorld();
    const stranger = await newWorld();
    const { listing, result } = await imported(owner);
    const reviewId = reviewOf(result.reviews, 2);
    const reply = value(
      await h.service.draftReply({ ...cmd(owner), reviewId, body: NEGATIVE_REPLY }),
    );
    const as = { ...cmd(stranger), brandId: owner.brandId };
    expect(
      await h.service.getReview({ tenantId: stranger.tenantId, brandId: owner.brandId }, reviewId),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.service.submitReply({ ...as, replyId: reply.id })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(
      await h.service.importReviews({ ...as, locationId: listing.id, csv: CSV }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await h.service.listingFacts({ tenantId: stranger.tenantId, brandId: owner.brandId }),
    ).toEqual({
      locations: 0,
      managerAccess: 0,
      verified: 0,
    });
    const visible = await withAccessScope(db, { tenantId: stranger.tenantId }, (trx) =>
      trx
        .selectFrom('local_search.reviews')
        .select('id')
        .where('brand_id', '=', owner.brandId)
        .execute(),
    );
    expect(visible).toEqual([]);
    expect(await approvalRows(stranger.tenantId)).toEqual([]);
  });
});

describe('refusals the database makes', () => {
  /** Someone decided the approval request outside this module (it is module-decided in the API). */
  const decideElsewhere = (world: World) =>
    admin((client) =>
      client.query(
        `UPDATE core.approval_requests SET status = 'approved', decided_by = $2, decided_at = now()
          WHERE tenant_id = $1 AND status = 'pending'`,
        [world.tenantId, world.userId],
      ),
    );

  it('keeps a reply or request pending when its approval was already decided', async () => {
    const world = await newWorld();
    const { result } = await imported(world);
    const reply = value(
      await h.service.draftReply({
        ...cmd(world),
        reviewId: reviewOf(result.reviews, 2),
        body: NEGATIVE_REPLY,
      }),
    );
    value(await h.service.submitReply({ ...cmd(world), replyId: reply.id }));
    const request = value(
      await h.service.createRequest({
        ...cmd(world),
        request: { contact: { kind: 'pipeline_contact', ref: ids.next() }, channel: 'email' },
      }),
    );
    value(await h.service.submitRequest({ ...cmd(world), requestId: request.id }));
    await decideElsewhere(world);
    expect(
      await h.service.decideReply({ ...cmd(world), replyId: reply.id, decision: 'approve' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await h.service.decideRequest({ ...cmd(world), requestId: request.id, decision: 'approve' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(value(await h.service.getReply(ref(world), reply.id)).status).toBe('pending_approval');
  });

  it('re-checks a stored request message on submit and edits channel and message one at a time', async () => {
    const world = await newWorld();
    await location(world);
    const request = value(
      await h.service.createRequest({
        ...cmd(world),
        request: { contact: { kind: 'external', ref: 'JOB-77' }, channel: 'line' },
      }),
    );
    const channelOnly = value(
      await h.service.updateRequest({
        ...cmd(world),
        requestId: request.id,
        changes: { channel: 'sms' },
      }),
    );
    expect(channelOnly).toMatchObject({ channel: 'sms', message: request.message });
    const messageOnly = value(
      await h.service.updateRequest({
        ...cmd(world),
        requestId: request.id,
        changes: { message: 'ขอบคุณที่ไว้ใจให้เราดูแลงานติดตั้งค่ะ' },
      }),
    );
    expect(messageOnly).toMatchObject({ channel: 'sms', message: 'ขอบคุณที่ไว้ใจให้เราดูแลงานติดตั้งค่ะ' });
    // A message written past the domain (an old row, a manual fix) is checked again.
    await admin((client) =>
      client.query(
        `UPDATE local_search.review_requests SET message = 'รีวิวแลกส่วนลด' WHERE id = $1`,
        [request.id],
      ),
    );
    expect(await h.service.submitRequest({ ...cmd(world), requestId: request.id })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { rules: ['incentive'] } },
    });
  });

  it('answers NOT_FOUND when the brand or the content item behind a write does not exist', async () => {
    const world = await newWorld();
    const ghost = { ...cmd(world), brandId: ids.next<'BrandId'>() };
    expect(
      await h.service.createRequest({
        ...ghost,
        request: { contact: { kind: 'external', ref: 'X-1' }, channel: 'line' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await h.service.recordFactCheck({
        ...ghost,
        check: {
          assistant: 'perplexity',
          observedOn: '2026-12-02',
          question: 'ร้านไหนดี',
          answerExcerpt: 'ไม่พบข้อมูล',
          topic: 'service',
          profileFact: 'ให้บริการในลำปาง',
          verdict: 'accurate',
        },
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const stub = h.stub(world.brandId);
    stub.keywords = ['ซาวด์บาธ ลำปาง'];
    stub.contentPhantom = true;
    expect(await h.service.generateAreaPages(cmd(world))).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('checks replies against the playbook alone when the brand has no model or profile', async () => {
    const world = await newWorld();
    const { result } = await imported(world);
    const stub = h.stub(world.brandId);
    stub.profile = null;
    stub.model = { businessModel: 'quote_project', claimPacks: ['financial_return'] };
    expect(
      await h.service.draftReply({
        ...cmd(world),
        reviewId: reviewOf(result.reviews, 5),
        body: 'ขอบคุณค่ะ ติดแล้วคืนทุนแน่นอน',
      }),
    ).toMatchObject({ ok: false, error: { details: { rules: ['prohibited_claim'] } } });
    stub.model = null;
    expect(
      value(
        await h.service.draftReply({
          ...cmd(world),
          reviewId: reviewOf(result.reviews, 4),
          body: 'ขอบคุณสำหรับรีวิวค่ะ',
        }),
      ).status,
    ).toBe('draft');
  });
});
