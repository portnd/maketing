import { describe, expect, it } from 'vitest';
import {
  canReach,
  jaccard,
  normalizeQuestion,
  questionFeatures,
  questionWords,
  SIMILARITY_THRESHOLD,
} from './similarity.js';

const similarity = (a: string, b: string) =>
  jaccard(questionFeatures(normalizeQuestion(a)), questionFeatures(normalizeQuestion(b)));

describe('normalizeQuestion', () => {
  it('drops politeness particles, question markers, punctuation and case', () => {
    expect(normalizeQuestion('มีที่จอดรถไหมครับ???')).toBe(normalizeQuestion('มีที่จอดรถมั้ยคะ'));
    expect(normalizeQuestion('Is there PARKING?!')).toBe('is there parking');
  });

  it('folds common spellings of one word', () => {
    expect(normalizeQuestion('ราคาเท่าไร')).toBe(normalizeQuestion('ราคาเท่าไหร่ครับ'));
    expect(normalizeQuestion('จองยังไง')).toBe(normalizeQuestion('จองอย่างไรคะ'));
  });

  it('ignores redaction placeholders, including one cut short at the end', () => {
    expect(normalizeQuestion('โทร [redacted-phone] ได้ไหม')).toBe(normalizeQuestion('โทรได้ไหม'));
    expect(normalizeQuestion('โทร [redacted-ph')).toBe('โทร');
  });

  it('removes invisible characters and normalises Unicode first', () => {
    expect(normalizeQuestion('ราคา​เท่าไหร่')).toBe(normalizeQuestion('ราคาเท่าไหร่'));
    expect(normalizeQuestion('café')).toBe(normalizeQuestion('café'));
  });

  it('keeps the words that carry the question', () => {
    expect(questionWords('มีคอร์สสำหรับองค์กรไหมคะ')).toEqual(['มี', 'คอร์ส', 'สำหรับ', 'องค์กร']);
  });
});

describe('questionFeatures', () => {
  it('has no features for an empty question', () => {
    expect(questionFeatures('').size).toBe(0);
  });

  it('uses the whole text as one gram when it is shorter than a trigram', () => {
    expect([...questionFeatures('ok')]).toEqual(['w:ok', 'c:ok']);
  });

  it('combines words with trigrams of the text without spaces', () => {
    expect([...questionFeatures('ab cd')]).toEqual(['w:ab', 'w:cd', 'c:abc', 'c:bcd']);
  });
});

describe('jaccard and canReach', () => {
  it('scores shared over all features, and empty sets as nothing shared', () => {
    expect(jaccard(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(1 / 3);
    expect(jaccard(new Set(['a']), new Set(['a']))).toBe(1);
    expect(jaccard(new Set(), new Set())).toBe(0);
    expect(jaccard(new Set(['a']), new Set())).toBe(0);
  });

  it('rules out pairs whose sizes alone keep them under the threshold', () => {
    expect(canReach(new Set(['a']), new Set(['a', 'b', 'c']), 0.5)).toBe(false);
    expect(canReach(new Set(['a', 'b', 'c']), new Set(['a', 'b']), 0.5)).toBe(true);
    expect(canReach(new Set(), new Set(), 0.5)).toBe(false);
  });
});

describe('near-identical questions', () => {
  it.each([
    ['ราคาเท่าไหร่ครับ', 'ราคาเท่าไรคะ'],
    ['ราคา sound bath เท่าไหร่', 'sound bath ราคาเท่าไหร่คะ'],
    ['คนท้องทำได้ไหมคะ', 'คนท้องทำได้มั้ย'],
    ['เปิดกี่โมง', 'เปิดกี่โมงถึงกี่โมงคะ'],
    ['Is there parking?', 'is there any parking'],
  ])('treats "%s" and "%s" as the same question', (a, b) => {
    expect(similarity(a, b)).toBeGreaterThanOrEqual(SIMILARITY_THRESHOLD);
  });

  it.each([
    ['มีที่จอดรถไหมครับ', 'ราคาเท่าไหร่ครับ'],
    ['มีคอร์สสำหรับองค์กรไหม', 'มีคอร์สสำหรับเด็กไหม'],
    ['Do you offer home sessions?', 'Do you have parking?'],
    ['ทำได้ไหม', 'ไปได้ไหม'],
  ])('keeps "%s" and "%s" apart', (a, b) => {
    expect(similarity(a, b)).toBeLessThan(SIMILARITY_THRESHOLD);
  });
});
