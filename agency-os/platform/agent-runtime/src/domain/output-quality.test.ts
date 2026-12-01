import { describe, expect, it } from 'vitest';
import {
  findRepetition,
  findRepetitionInOutput,
  MAX_REPETITION_UNIT,
  MAX_SCAN_DEPTH,
  MIN_REPEATED_SPAN,
  MIN_REPEATS,
} from './output-quality.js';

/** 41 distinct characters, so no shorter period hides inside the unit. */
const DISTINCT = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

describe('findRepetition', () => {
  it('flags the looping handoff reason seen in the 2026-12-01 demo run', () => {
    const text = `ควรให้ทีมงานตอบต่อ${'.ค่ะ'.repeat(16)}`;
    expect(findRepetition(text)).toEqual({ unitLength: 4, repeats: 16, offset: 18 });
  });

  it('needs MIN_REPEATS whole repeats of a unit', () => {
    expect(MIN_REPEATS).toBe(8);
    expect(findRepetition('.ค่ะ'.repeat(8))).toEqual({ unitLength: 4, repeats: 8, offset: 0 });
    expect(findRepetition('.ค่ะ'.repeat(7))).toBeUndefined();
  });

  it('needs a repeated stretch of at least MIN_REPEATED_SPAN', () => {
    expect(MIN_REPEATED_SPAN).toBe(24);
    expect(findRepetition('ab'.repeat(12))).toEqual({ unitLength: 2, repeats: 12, offset: 0 });
    expect(findRepetition('ab'.repeat(11))).toBeUndefined();
  });

  it('catches single-character runs through the two-character unit', () => {
    expect(findRepetition('5'.repeat(24))).toEqual({ unitLength: 2, repeats: 12, offset: 0 });
    expect(findRepetition('5'.repeat(23))).toBeUndefined();
  });

  it('reports the smallest unit and where the stretch starts', () => {
    expect(findRepetition(`hello ${'.ค่ะ'.repeat(10)}`)).toEqual({
      unitLength: 4,
      repeats: 10,
      offset: 6,
    });
    expect(findRepetition(`${'ค่ะ '.repeat(8)}ok`)).toEqual({
      unitLength: 4,
      repeats: 8,
      offset: 0,
    });
  });

  it('counts repeats only up to where the loop ends, not to the end of the text', () => {
    expect(findRepetition(`${'.ค่ะ'.repeat(10)} แล้วทีมงานจะติดต่อกลับไปนะคะ`)).toEqual({
      unitLength: 4,
      repeats: 10,
      offset: 0,
    });
  });

  it(`considers units up to ${String(MAX_REPETITION_UNIT)} code units`, () => {
    const longest = DISTINCT.slice(0, MAX_REPETITION_UNIT);
    const tooLong = DISTINCT.slice(0, MAX_REPETITION_UNIT + 1);
    expect(findRepetition(longest.repeat(8))).toEqual({ unitLength: 40, repeats: 8, offset: 0 });
    expect(findRepetition(tooLong.repeat(8))).toBeUndefined();
  });

  it('ignores decorative runs with no letter or digit', () => {
    expect(findRepetition('-'.repeat(60))).toBeUndefined();
    expect(findRepetition('✨'.repeat(30))).toBeUndefined();
    expect(findRepetition('|---'.repeat(12))).toBeUndefined();
    expect(findRepetition(' \n'.repeat(20))).toBeUndefined();
  });

  it('still catches a worded loop after a decorative run', () => {
    expect(findRepetition(`${'-'.repeat(30)}x${'ab'.repeat(12)}`)).toEqual({
      unitLength: 2,
      repeats: 12,
      offset: 31,
    });
  });

  it('leaves ordinary Thai and English copy alone', () => {
    const copy = [
      'session ส่วนตัว 90 นาที สำหรับ 1–4 คน ที่บ้านของคุณ เราเตรียมเครื่องดนตรี เสื่อ และหมอนไปให้ครบ',
      'ราคา 3,500 บาท ในเขตกรุงเทพฯ ชั้นใน พื้นที่ปริมณฑลเพิ่มค่าเดินทาง 500 บาท ค่ะ ค่ะ',
      'Give your team 60 minutes to pause together — book a Corporate Sound Bath. 555 ✨✨✨',
      'ดี ๆ ช้า ๆ ใจเย็น ๆ ฮ่า ๆ ๆ',
    ].join('\n\n');
    expect(findRepetition(copy)).toBeUndefined();
    expect(findRepetition('')).toBeUndefined();
    expect(findRepetition('a')).toBeUndefined();
  });
});

describe('findRepetitionInOutput', () => {
  const loop = '.ค่ะ'.repeat(10);

  it('checks a plain string with an empty path', () => {
    expect(findRepetitionInOutput(loop)).toMatchObject({ path: '', unitLength: 4 });
  });

  it('names the field by keys and indexes', () => {
    // Non-text values come first, so the walk has to step over them to reach the loop.
    const output = {
      missing: null,
      score: 3,
      flag: true,
      answer: 'ปกติ',
      findings: [{ quote: 'ok' }, { quote: loop }],
    };
    expect(findRepetitionInOutput(output)).toEqual({
      path: 'findings.1.quote',
      unitLength: 4,
      repeats: 10,
      offset: 0,
    });
  });

  it('returns the first finding in field order', () => {
    expect(findRepetitionInOutput({ a: 'fine', b: loop, c: loop })?.path).toBe('b');
  });

  it('returns undefined for clean output and non-text values', () => {
    expect(findRepetitionInOutput({ answer: 'สวัสดีค่ะ', sources: [1, 2] })).toBeUndefined();
    expect(findRepetitionInOutput(undefined)).toBeUndefined();
    expect(findRepetitionInOutput(42)).toBeUndefined();
  });

  it(`stops descending after ${String(MAX_SCAN_DEPTH)} levels`, () => {
    const nest = (levels: number): unknown => {
      let value: unknown = loop;
      for (let level = 0; level < levels; level += 1) value = { a: value };
      return value;
    };
    expect(findRepetitionInOutput(nest(MAX_SCAN_DEPTH))?.path).toBe(
      Array.from({ length: MAX_SCAN_DEPTH }, () => 'a').join('.'),
    );
    expect(findRepetitionInOutput(nest(MAX_SCAN_DEPTH + 1))).toBeUndefined();
  });
});
