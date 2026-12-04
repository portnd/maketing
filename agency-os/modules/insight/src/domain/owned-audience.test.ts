import { describe, expect, it } from 'vitest';
import {
  intentTerms,
  MIN_GROUP_SIZE,
  mergeSmallGroups,
  queryHasTerm,
  repeatRate,
  summariseQueries,
  TOP_QUERIES,
} from './owned-audience.js';

const noPersonalData = () => false;

describe('queryHasTerm', () => {
  it('matches Thai anywhere and English as whole words', () => {
    expect(queryHasTerm('ซาวด์บาธราคาเท่าไหร่', 'ราคา')).toBe(true);
    expect(queryHasTerm('sound bath near me', 'near me')).toBe(true);
    expect(queryHasTerm('sound bath nearby', 'near me')).toBe(false);
    expect(queryHasTerm('bestseller', 'best')).toBe(false);
    expect(queryHasTerm('sound bath', '')).toBe(false);
  });
});

describe('summariseQueries', () => {
  const rows = [
    { query: 'sound bath ราคา', impressions: 300, clicks: 30 },
    { query: 'sound bath กรุงเทพ', impressions: 200, clicks: 10 },
    { query: 'sound bath นอนไม่หลับ', impressions: 150, clicks: 5 },
    { query: 'sound healing team building', impressions: 120, clicks: 6 },
    { query: 'ชามร้อง', impressions: 50, clicks: 0 },
    { query: 'call 0812345678', impressions: 40, clicks: 0 },
  ];

  it('drops queries with personal data, ranks the rest and flags health conditions', () => {
    const summary = summariseQueries(rows, (text) => text.includes('0812345678'), []);
    expect(summary.totalQueries).toBe(6);
    expect(summary.droppedForPersonalData).toBe(1);
    expect(summary.topQueries.map((row) => row.query)).toEqual([
      'sound bath ราคา',
      'sound bath กรุงเทพ',
      'sound bath นอนไม่หลับ',
      'sound healing team building',
      'ชามร้อง',
    ]);
    expect(summary.topQueries.find((row) => row.mentionsHealthCondition)?.query).toBe(
      'sound bath นอนไม่หลับ',
    );
  });

  it('groups queries into intents and repeated tokens', () => {
    const summary = summariseQueries(rows, noPersonalData, ['กรุงเทพ']);
    expect(summary.intents).toEqual([
      { theme: 'price', queries: 1, impressions: 300, clicks: 30 },
      { theme: 'local', queries: 1, impressions: 200, clicks: 10 },
      { theme: 'corporate', queries: 1, impressions: 120, clicks: 6 },
    ]);
    expect(summary.tokens).toEqual([
      { theme: 'sound', queries: 4, impressions: 770, clicks: 51 },
      { theme: 'bath', queries: 3, impressions: 650, clicks: 45 },
    ]);
  });

  it("finds local intent by near-me words and the brand's own service areas, not Bangkok", () => {
    const solar = [
      { query: 'ติดโซลาร์เซลล์ ลำปาง', impressions: 90, clicks: 9 },
      { query: 'solar cell กรุงเทพ', impressions: 80, clicks: 4 },
      { query: 'ช่างติดโซลาร์ใกล้ฉัน', impressions: 70, clicks: 7 },
      { query: 'solar installer nearby', impressions: 60, clicks: 2 },
    ];
    expect(summariseQueries(solar, noPersonalData, ['ลำปาง']).intents).toEqual([
      { theme: 'local', queries: 3, impressions: 220, clicks: 18 },
    ]);
    expect(summariseQueries(solar, noPersonalData, []).intents).toEqual([
      { theme: 'local', queries: 2, impressions: 130, clicks: 9 },
    ]);
  });

  it('adds service areas to the local terms only', () => {
    expect(intentTerms('local', ['ลำปาง'])).toEqual([
      'ใกล้ฉัน',
      'ใกล้',
      'แถว',
      'ที่ไหน',
      'near me',
      'nearby',
      'where',
      'ลำปาง',
    ]);
    expect(intentTerms('price', ['ลำปาง'])).not.toContain('ลำปาง');
    expect(intentTerms('local', [])).not.toContain('กรุงเทพ');
  });

  it('keeps at most the top queries', () => {
    const many = Array.from({ length: TOP_QUERIES + 5 }, (_, i) => ({
      query: `q${String(i)}`,
      impressions: i,
      clicks: 0,
    }));
    expect(summariseQueries(many, noPersonalData, []).topQueries).toHaveLength(TOP_QUERIES);
  });
});

describe('small groups and repeat rate', () => {
  it('merges groups under the minimum into "other"', () => {
    expect(
      mergeSmallGroups(
        [
          { label: 'Bang Na', count: 2 },
          { label: 'Sathorn', count: 5 },
          { label: 'Ari', count: 5 },
          { label: 'Nonthaburi', count: 1 },
          { label: 'Empty', count: 0 },
        ],
        'other',
      ),
    ).toEqual([
      { label: 'Ari', count: 5 },
      { label: 'Sathorn', count: 5 },
      { label: 'other', count: 3 },
    ]);
    expect(mergeSmallGroups([{ label: 'A', count: MIN_GROUP_SIZE }], 'other')).toEqual([
      { label: 'A', count: MIN_GROUP_SIZE },
    ]);
  });

  it('computes the repeat rate over identified customers, hidden below the minimum', () => {
    expect(repeatRate(['a', 'a', 'b', 'c', null, 'c', 'c'])).toEqual({
      identifiedCustomers: 3,
      repeatCustomers: 2,
      rate: 2 / 3,
    });
    expect(repeatRate(['a', 'a', null])).toEqual({
      identifiedCustomers: 1,
      repeatCustomers: 1,
      rate: null,
    });
  });
});
