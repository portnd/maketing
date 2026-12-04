import type { AppError, Result } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { NAME_PLACEHOLDER } from './deidentify.js';
import {
  CSV_COLUMNS,
  MAX_RESOLUTION_NOTE_CHARS,
  MAX_REVIEW_AGE_DAYS,
  MAX_REVIEW_CHARS,
  NEGATIVE_MAX_RATING,
  parseRating,
  parseReviewDate,
  readReviewExport,
  resolveEscalation,
  reviewHash,
} from './review.js';

/** The refusal message of a result, or undefined when it succeeded. */
const messageOf = (result: Result<unknown, AppError>): string | undefined =>
  result.ok ? undefined : result.error.message;

const NOW = new Date('2026-12-04T03:00:00.000Z');
const LOCATION = '0190a1b2-0000-7000-8000-000000000001';

function read(csv: string) {
  return readReviewExport(csv, LOCATION, NOW);
}

function rows(csv: string) {
  const result = read(csv);
  if (!result.ok) throw result.error;
  return result.value;
}

function refusal(csv: string) {
  const result = read(csv);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

describe('parseRating', () => {
  it.each([
    ['5', 5],
    [' 1 ', 1],
    ['3.0', 3],
    ['FIVE', 5],
    ['four', 4],
    ['Three', 3],
    ['TWO', 2],
    ['one', 1],
  ])('reads %j as %i stars', (value, stars) => {
    expect(parseRating(value)).toBe(stars);
  });

  it.each(['0', '6', '4.5', '', 'five stars', '5.00', '.0', 'SIX'])('refuses %j', (value) => {
    expect(parseRating(value)).toBeUndefined();
  });
});

describe('parseReviewDate', () => {
  it('reads a calendar date as it is and an instant as its Bangkok date', () => {
    expect(parseReviewDate(' 2026-11-30 ')).toBe('2026-11-30');
    expect(parseReviewDate('2026-11-30T18:00:00Z')).toBe('2026-12-01');
    expect(parseReviewDate('2026-11-30T18:00Z')).toBe('2026-12-01');
    expect(parseReviewDate('2026-11-30T23:00:00.123+07:00')).toBe('2026-11-30');
  });

  it.each(['2026-02-30', '30/11/2026', '2026-11-30T25:00:00Z', '2026-11-30T10:00:00', 'x'])(
    'refuses %j',
    (value) => {
      expect(parseReviewDate(value)).toBeUndefined();
    },
  );
});

describe('reviewHash', () => {
  const row = { reviewId: '', reviewedOn: '2026-12-01', rating: 5, text: 'ดี', reviewer: 'Pim' };

  it('is a stable SHA-256 hex key', () => {
    expect(reviewHash(LOCATION, row)).toMatch(/^[0-9a-f]{64}$/u);
    expect(reviewHash(LOCATION, row)).toBe(reviewHash(LOCATION, { ...row }));
  });

  it('keys on the review id when there is one, whatever the rest says', () => {
    const a = reviewHash(LOCATION, { ...row, reviewId: 'r1' });
    expect(reviewHash(LOCATION, { ...row, reviewId: 'r1', text: 'other', rating: 1 })).toBe(a);
    expect(reviewHash(LOCATION, { ...row, reviewId: 'r2' })).not.toBe(a);
  });

  it('keys on every exported field without an id, and on the listing', () => {
    const base = reviewHash(LOCATION, row);
    for (const change of [
      { reviewedOn: '2026-12-02' },
      { rating: 4 },
      { text: 'ดีมาก' },
      { reviewer: 'Ploy' },
    ]) {
      expect(reviewHash(LOCATION, { ...row, ...change })).not.toBe(base);
    }
    expect(reviewHash('0190a1b2-0000-7000-8000-000000000002', row)).not.toBe(base);
  });
});

describe('readReviewExport', () => {
  it('reads every review, de-identified, with stars, date and escalation', () => {
    const imported = rows(
      [
        'review_id,reviewer,rating,date,text,owner_reply',
        'r1,Anon Pattana,5,2026-12-01,"Anon ประทับใจมาก โทร 0812345678",ขอบคุณค่ะ',
        'r2,สมหญิง,3,2026-11-30,บริการช้า,',
        'r3,Pim,1,2026-11-29T20:00:00Z,,no',
      ].join('\n'),
    );
    expect(imported).toHaveLength(3);
    expect(imported[0]).toMatchObject({
      rating: 5,
      reviewedOn: '2026-12-01',
      body: `${NAME_PLACEHOLDER} ประทับใจมาก โทร [redacted-phone]`,
      redactedItems: 2,
      ownerReplied: true,
      escalation: 'none',
    });
    expect(imported[0]?.externalHash).toBe(
      reviewHash(LOCATION, {
        reviewId: 'r1',
        reviewedOn: '2026-12-01',
        rating: 5,
        text: '',
        reviewer: '',
      }),
    );
    expect(imported[1]).toMatchObject({
      rating: 3,
      body: 'บริการช้า',
      redactedItems: 0,
      ownerReplied: false,
      escalation: 'open',
    });
    expect(imported[2]).toMatchObject({
      rating: 1,
      reviewedOn: '2026-11-30',
      body: null,
      ownerReplied: false,
      escalation: 'open',
    });
    for (const review of imported) {
      expect(JSON.stringify(review)).not.toContain('Pattana');
      expect(JSON.stringify(review)).not.toContain('สมหญิง');
    }
  });

  it('escalates exactly the reviews of three stars or fewer', () => {
    expect(NEGATIVE_MAX_RATING).toBe(3);
    const imported = rows(
      [
        'rating,date',
        '1,2026-12-01',
        '2,2026-12-01',
        '3,2026-12-01',
        '4,2026-12-01',
        '5,2026-12-01',
      ].join('\n'),
    );
    expect(imported.map((review) => review.escalation)).toEqual([
      'open',
      'open',
      'open',
      'none',
      'none',
    ]);
  });

  it('accepts the header names common export tools use', () => {
    expect(CSV_COLUMNS.rating).toContain('stars');
    const imported = rows('Stars,Review Date,Comment,Author\nFIVE,2026-12-01,เยี่ยม,Ploy');
    expect(imported).toEqual([
      expect.objectContaining({ rating: 5, reviewedOn: '2026-12-01', body: 'เยี่ยม' }),
    ]);
  });

  it('counts the same review twice in a file once', () => {
    const imported = rows(
      ['id,rating,date', 'a,5,2026-12-01', 'a,5,2026-12-01', 'b,5,2026-12-01'].join('\n'),
    );
    expect(imported).toHaveLength(2);
  });

  it('reads the owner-reply column: any reply text is a reply, a no-like word is not', () => {
    const imported = rows(
      [
        'rating,date,text,reply',
        '5,2026-12-01,a,yes',
        '5,2026-12-01,b,-',
        '5,2026-12-01,c,ไม่มี',
        '5,2026-12-01,d,FALSE',
        '5,2026-12-01,e,N',
        '5,2026-12-01,f,0',
      ].join('\n'),
    );
    expect(imported.map((review) => review.ownerReplied)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('refuses an export without a rating or a date column', () => {
    for (const csv of ['date,text\n2026-12-01,a', 'rating,text\n5,a']) {
      const error = refusal(csv);
      expect(error.message).toBe(
        'Invalid review import: the export needs a rating and a date column',
      );
      expect(error.details).toEqual({ field: 'csv' });
    }
  });

  it('refuses the whole file for one bad row, naming the row', () => {
    const error = refusal('rating,date\n5,2026-12-01\nsix,2026-12-01');
    expect(error.message).toBe('Invalid review import: row 3 has no 1–5 star rating');
    expect(error.details).toEqual({ field: 'csv', row: 3 });
    expect(refusal('rating,date\n5,yesterday').message).toBe(
      'Invalid review import: row 2 has no valid review date',
    );
  });

  it('refuses future dates and dates older than Google Business Profile', () => {
    expect(refusal('rating,date\n5,2026-12-05').message).toContain(
      'row 2 has no valid review date',
    );
    const oldest = new Date(NOW.getTime() - MAX_REVIEW_AGE_DAYS * 86_400_000);
    const day = oldest.toISOString().slice(0, 10);
    expect(rows(`rating,date\n5,2026-12-04\n5,${day}`)).toHaveLength(2);
    const older = new Date(oldest.getTime() - 86_400_000).toISOString().slice(0, 10);
    expect(refusal(`rating,date\n5,${older}`).message).toContain('no valid review date');
  });

  it('refuses text longer than the limit after de-identification', () => {
    expect(rows(`rating,date,text\n5,2026-12-01,${'ก'.repeat(MAX_REVIEW_CHARS)}`)).toHaveLength(1);
    expect(
      refusal(`rating,date,text\n5,2026-12-01,${'ก'.repeat(MAX_REVIEW_CHARS + 1)}`).message,
    ).toBe(
      `Invalid review import: row 2 has text longer than ${String(MAX_REVIEW_CHARS)} characters`,
    );
  });

  it('passes CSV errors through', () => {
    expect(refusal('').message).toBe('Invalid CSV: the file is empty');
  });
});

describe('resolveEscalation', () => {
  it('resolves an open escalation with a cleaned note, or none', () => {
    expect(resolveEscalation({ escalation: 'open' }, '  โทรคุยแล้ว ')).toEqual({
      ok: true,
      value: 'โทรคุยแล้ว',
    });
    expect(resolveEscalation({ escalation: 'open' }, '   ')).toEqual({ ok: true, value: null });
    expect(
      resolveEscalation({ escalation: 'open' }, 'x'.repeat(MAX_RESOLUTION_NOTE_CHARS)),
    ).toMatchObject({
      ok: true,
    });
  });

  it('refuses a review that is not escalated or already resolved', () => {
    for (const escalation of ['none', 'resolved'] as const) {
      const result = resolveEscalation({ escalation }, 'note');
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { escalation } },
      });
      expect(messageOf(result)).toBe(`Cannot resolve an escalation that is ${escalation}`);
    }
  });

  it('refuses a note over the limit', () => {
    const result = resolveEscalation(
      { escalation: 'open' },
      'x'.repeat(MAX_RESOLUTION_NOTE_CHARS + 1),
    );
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'note' } } });
    expect(messageOf(result)).toBe('Invalid escalation: note must be at most 1000 characters');
  });
});
