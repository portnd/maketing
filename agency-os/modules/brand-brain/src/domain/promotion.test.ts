import { describe, expect, it } from 'vitest';
import {
  bangkokDate,
  changedFields,
  comparePromotions,
  patchPromotion,
  preparePromotion,
  promotionState,
  MAX_PROMOTION_NAME_LENGTH,
  MAX_PROMOTION_OFFER_LENGTH,
  type PromotionFields,
} from './promotion.js';

const today = '2026-12-19';
const field = (result: { ok: boolean; error?: { details?: unknown } }) =>
  result.ok ? undefined : (result.error?.details as { field: string }).field;

describe('bangkokDate', () => {
  it('turns at midnight in Bangkok, not in UTC', () => {
    expect(bangkokDate(new Date('2026-12-18T16:59:59Z'))).toBe('2026-12-18');
    expect(bangkokDate(new Date('2026-12-18T17:00:00Z'))).toBe('2026-12-19');
  });
});

describe('preparePromotion', () => {
  it('keeps the shop words, cleaned, and starts today by default', () => {
    expect(
      preparePromotion(
        {
          name: '  Holiday\nCollection ',
          offer: 'อาร์ต 1–2 นิ้ว 1,200 บาท\r\n\r\n\r\nเซ็ตพิเศษ 2,000 บาท',
        },
        today,
      ),
    ).toEqual({
      ok: true,
      value: {
        name: 'Holiday Collection',
        offer: 'อาร์ต 1–2 นิ้ว 1,200 บาท\n\nเซ็ตพิเศษ 2,000 บาท',
        startsOn: today,
        origin: 'team',
      },
    });
  });

  it('takes dates, an origin and an https link', () => {
    const result = preparePromotion(
      {
        name: 'บัตรของขวัญ',
        offer: 'บัตร 1,000 บาท ใช้ได้ทุกบริการ',
        startsOn: '2026-12-06',
        endsOn: '2026-12-31',
        origin: 'found',
        sourceUrl: ' https://www.facebook.com/facultynails/posts/1 ',
      },
      today,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'บัตรของขวัญ',
        offer: 'บัตร 1,000 บาท ใช้ได้ทุกบริการ',
        startsOn: '2026-12-06',
        endsOn: '2026-12-31',
        origin: 'found',
        sourceUrl: 'https://www.facebook.com/facultynails/posts/1',
      },
    });
    expect(
      preparePromotion({ name: 'a', offer: 'b', endsOn: null, sourceUrl: null }, today),
    ).toMatchObject({
      ok: true,
      value: { startsOn: today },
    });
  });

  it.each([
    [{ name: ' ', offer: 'b' }, 'name'],
    [{ name: 'a'.repeat(MAX_PROMOTION_NAME_LENGTH + 1), offer: 'b' }, 'name'],
    [{ name: 'a', offer: '​' }, 'offer'],
    [{ name: 'a', offer: 'b'.repeat(MAX_PROMOTION_OFFER_LENGTH + 1) }, 'offer'],
    [{ name: 'a', offer: 'b', startsOn: '2026-02-30' }, 'startsOn'],
    [{ name: 'a', offer: 'b', startsOn: '20266-01-01' }, 'startsOn'],
    [{ name: 'a', offer: 'b', startsOn: '1999-12-31' }, 'startsOn'],
    [{ name: 'a', offer: 'b', endsOn: '19/12/2026' }, 'endsOn'],
    [{ name: 'a', offer: 'b', startsOn: '2026-12-20', endsOn: '2026-12-19' }, 'endsOn'],
    [{ name: 'a', offer: 'b', origin: 'ai' }, 'origin'],
    [{ name: 'a', offer: 'b', sourceUrl: 'http://example.com' }, 'sourceUrl'],
    [{ name: 'a', offer: 'b', sourceUrl: 'https://exa mple.com' }, 'sourceUrl'],
    [{ name: 'a', offer: 'b', sourceUrl: 'not a link' }, 'sourceUrl'],
    [{ name: 'a', offer: 'b', sourceUrl: `https://e.com/${'a'.repeat(2_040)}` }, 'sourceUrl'],
  ])('refuses %o on %s', (input, name) => {
    const result = preparePromotion(input, today);
    expect(result.ok).toBe(false);
    expect(field(result)).toBe(name);
  });

  it('accepts a one-day promotion', () => {
    expect(
      preparePromotion({ name: 'a', offer: 'b', startsOn: today, endsOn: today }, today).ok,
    ).toBe(true);
  });
});

describe('patchPromotion', () => {
  const current: PromotionFields = {
    name: 'บัตรของขวัญ',
    offer: 'บัตร 1,000 บาท',
    startsOn: '2026-12-06',
    endsOn: '2026-12-31',
    sourceUrl: 'https://www.facebook.com/facultynails/posts/1',
  };

  it('keeps what is absent and clears what is null', () => {
    expect(patchPromotion(current, {})).toEqual({ ok: true, value: current });
    expect(
      patchPromotion(current, { endsOn: null, sourceUrl: null, offer: ' บัตร 1,500 บาท ' }),
    ).toEqual({
      ok: true,
      value: { name: 'บัตรของขวัญ', offer: 'บัตร 1,500 บาท', startsOn: '2026-12-06' },
    });
  });

  it('checks every changed field and the order of the dates', () => {
    expect(field(patchPromotion(current, { name: '' }))).toBe('name');
    expect(field(patchPromotion(current, { offer: '' }))).toBe('offer');
    expect(field(patchPromotion(current, { startsOn: '2027-01-01' }))).toBe('endsOn');
    expect(field(patchPromotion(current, { startsOn: 'x' }))).toBe('startsOn');
    expect(field(patchPromotion(current, { endsOn: '2026-12-05' }))).toBe('endsOn');
    expect(field(patchPromotion(current, { sourceUrl: 'ftp://x' }))).toBe('sourceUrl');
    expect(patchPromotion(current, { startsOn: '2026-12-01', endsOn: '2027-01-15' })).toMatchObject(
      {
        ok: true,
        value: { startsOn: '2026-12-01', endsOn: '2027-01-15' },
      },
    );
  });

  it('names the fields that changed, never their words', () => {
    const { endsOn: _endsOn, ...rest } = current;
    const after = { ...rest, offer: 'ใหม่' };
    expect(changedFields(current, after)).toEqual(['offer', 'endsOn']);
    expect(changedFields(current, current)).toEqual([]);
  });
});

describe('promotionState', () => {
  const on = { active: true, startsOn: '2026-12-06', endsOn: '2026-12-31' };

  it('reads the switch first, then the calendar, ends included', () => {
    expect(promotionState({ ...on, active: false }, today)).toBe('off');
    expect(promotionState(on, '2026-12-05')).toBe('upcoming');
    expect(promotionState(on, '2026-12-06')).toBe('running');
    expect(promotionState(on, '2026-12-31')).toBe('running');
    expect(promotionState(on, '2027-01-01')).toBe('ended');
    expect(promotionState({ active: true, startsOn: '2026-01-01' }, '2030-01-01')).toBe('running');
  });

  it('orders running, upcoming, ended, off; the latest start first', () => {
    const list = [
      { id: '1', state: 'off' as const, startsOn: '2026-12-10' },
      { id: '2', state: 'ended' as const, startsOn: '2026-11-01' },
      { id: '3', state: 'running' as const, startsOn: '2026-12-01' },
      { id: '4', state: 'running' as const, startsOn: '2026-12-06' },
      { id: '5', state: 'upcoming' as const, startsOn: '2026-12-25' },
      { id: '6', state: 'running' as const, startsOn: '2026-12-06' },
    ];
    expect([...list].sort(comparePromotions).map(({ id }) => id)).toEqual([
      '6',
      '4',
      '3',
      '5',
      '2',
      '1',
    ]);
  });
});
