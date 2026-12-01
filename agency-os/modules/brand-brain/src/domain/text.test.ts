import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chunkText, DEFAULT_CHUNK_OPTIONS, joinChunks, normalizeText } from './text.js';

describe('normalizeText', () => {
  it('unifies line endings, spaces and blank lines', () => {
    expect(normalizeText('  Sound\tbath \r\n\r\n\r\n\r\nfor   teams\r')).toBe(
      'Sound bath\n\nfor teams',
    );
  });

  it('removes invisible characters that survive copy-paste', () => {
    expect(normalizeText('﻿เสียง​บำบัด\u0007')).toBe('เสียงบำบัด');
  });

  it('treats a lone carriage return as a line break', () => {
    expect(normalizeText('one\rtwo')).toBe('one\ntwo');
  });

  it('turns tabs, form feeds and vertical tabs into single spaces', () => {
    expect(normalizeText('a\t\fb\vc')).toBe('a b c');
  });

  it('turns non-breaking and ideographic spaces into plain spaces', () => {
    expect(normalizeText('a  b　c')).toBe('a b c');
  });

  it('composes to NFC so the same text always hashes the same', () => {
    expect(normalizeText('é')).toBe('é');
  });

  it('trims every line but keeps single line breaks', () => {
    expect(normalizeText(' line one \n  line two ')).toBe('line one\nline two');
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (raw) => {
        const once = normalizeText(raw);
        expect(normalizeText(once)).toBe(once);
      }),
    );
  });
});

describe('chunkText', () => {
  const small = { maxChars: 40, overlapChars: 10 };

  it('returns no chunks for empty text', () => {
    expect(chunkText('')).toEqual([]);
  });

  it('keeps short text as one chunk', () => {
    expect(chunkText('Sound healing for teams.')).toEqual(['Sound healing for teams.']);
  });

  it('packs paragraphs together while they fit', () => {
    expect(chunkText('First paragraph.\n\nSecond one.', small)).toEqual([
      'First paragraph.\n\nSecond one.',
    ]);
  });

  it('starts a new chunk with overlapping trailing words', () => {
    const chunks = chunkText('The first paragraph is long.\n\nThe second paragraph is too.', small);
    expect(chunks).toEqual([
      'The first paragraph is long.',
      'is long.\n\nThe second paragraph is too.',
    ]);
  });

  it('splits a long Thai paragraph on word boundaries, never inside a word', () => {
    const thai = 'เสียงบำบัดช่วยให้ร่างกายผ่อนคลาย'.repeat(4);
    const chunks = chunkText(thai, { maxChars: 30, overlapChars: 0 });
    expect(chunks.join('')).toBe(thai);
    expect(chunks.length).toBeGreaterThan(1);
    const wordBoundaries = new Set(
      Array.from(new Intl.Segmenter('th', { granularity: 'word' }).segment(thai), (s) => s.index),
    );
    let offset = 0;
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(30);
      expect(wordBoundaries.has(offset)).toBe(true);
      offset += chunk.length;
    }
  });

  it('fills a piece exactly to the limit when the words fit', () => {
    // "aaaa bbbb " is 10 characters, so it stays one piece at maxChars 10.
    expect(chunkText('aaaa bbbb cccc', { maxChars: 10, overlapChars: 0 })).toEqual([
      'aaaa bbbb',
      'cccc',
    ]);
  });

  it('cuts a single over-long word by length', () => {
    const url = `https://example.com/${'a'.repeat(50)}`;
    const chunks = chunkText(url, { maxChars: 30, overlapChars: 0 });
    expect(chunks.join('')).toBe(url);
    expect(chunks.every((chunk) => chunk.length <= 30)).toBe(true);
  });

  it('skips the overlap when it would not fit with the next paragraph', () => {
    const chunks = chunkText(`short\n\n${'x'.repeat(40)}`, small);
    expect(chunks).toEqual(['short', 'x'.repeat(40)]);
  });

  it('uses 1 500-character chunks with a 200-character overlap by default', () => {
    expect(DEFAULT_CHUNK_OPTIONS).toEqual({ maxChars: 1_500, overlapChars: 200 });
  });

  it.each([
    [{ maxChars: 0, overlapChars: 0 }],
    [{ maxChars: 1.5, overlapChars: 0 }],
    [{ maxChars: 10, overlapChars: 10 }],
    [{ maxChars: 10, overlapChars: -1 }],
  ])('rejects invalid options %j', (options) => {
    expect(() => chunkText('text', options)).toThrow(RangeError);
  });

  it('never exceeds the limit, emits contiguous spans and loses no text', () => {
    const word = fc.constantFrom('เสียง', 'บำบัด', 'ผ่อนคลาย', 'sound', 'bath', 'team', '2026');
    const paragraph = fc.array(word, { minLength: 1, maxLength: 30 }).map((w) => w.join(' '));
    fc.assert(
      fc.property(
        fc.array(paragraph, { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 20, max: 120 }),
        fc.integer({ min: 0, max: 19 }),
        (paragraphs, maxChars, overlapChars) => {
          const text = normalizeText(paragraphs.join('\n\n'));
          const chunks = chunkText(text, { maxChars, overlapChars });
          expect(chunks.length).toBeGreaterThan(0);
          for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(maxChars);
            expect(chunk.trim()).toBe(chunk);
            expect(chunk.length).toBeGreaterThan(0);
          }
          // Each chunk is a contiguous span of the source (ignoring whitespace), overlap included.
          const compact = (value: string) => value.replace(/\s+/g, '');
          for (const chunk of chunks) expect(compact(text)).toContain(compact(chunk));
          expect(chunkText(text, { maxChars, overlapChars })).toEqual(chunks);
          // Without overlap, the chunks reproduce the source exactly (ignoring whitespace).
          expect(compact(chunkText(text, { maxChars, overlapChars: 0 }).join(''))).toBe(
            compact(text),
          );
        },
      ),
    );
  });
});

describe('joinChunks', () => {
  const small = { maxChars: 60, overlapChars: 20 };
  const squash = (text: string) => text.replace(/\s+/g, '');

  it('returns an empty text for no chunks and a lone chunk unchanged', () => {
    expect(joinChunks([])).toBe('');
    expect(joinChunks(['Sound healing for teams.'])).toBe('Sound healing for teams.');
  });

  it('drops the overlap carried into the next chunk', () => {
    const text = 'First paragraph about home sessions.\n\nSecond paragraph about pricing.';
    const chunks = chunkText(text, small);
    expect(chunks).toHaveLength(2);
    const lead = chunks[1]?.split('\n\n')[0] ?? '';
    expect(lead.length).toBeGreaterThan(0);
    expect(chunks[0]?.endsWith(lead)).toBe(true);
    expect(joinChunks(chunks, small.overlapChars)).toBe(text);
  });

  it('drops an overlap that itself spans a paragraph break', () => {
    expect(joinChunks(['w0 w1\n\nw2', 'w1\n\nw2\n\nw3 w4'], 9)).toBe('w0 w1\n\nw2\n\nw3 w4');
  });

  it('keeps a leading paragraph that is not an overlap of the previous chunk', () => {
    expect(joinChunks(['Alpha.', 'Beta.\n\nGamma.'], 20)).toBe('Alpha.\n\nBeta.\n\nGamma.');
  });

  it('keeps a lead longer than the overlap limit even when it repeats the previous ending', () => {
    const lead = 'x'.repeat(25);
    expect(joinChunks([`start ${lead}`, `${lead}\n\nnext`], 20)).toBe(
      `start ${lead}\n\n${lead}\n\nnext`,
    );
  });

  it('round-trips Thai text without losing or repeating a word', () => {
    const thai = normalizeText(
      Array.from(
        { length: 12 },
        (_, i) => `ย่อหน้าที่ ${String(i)} บริการ sound bath ที่บ้านและที่ออฟฟิศสำหรับทีมของคุณ`,
      ).join('\n\n'),
    );
    const chunks = chunkText(thai, { maxChars: 150, overlapChars: 50 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(joinChunks(chunks, 50)).toBe(thai);
  });

  it('keeps every word of distinct-word text in order, for any chunking (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 30 }), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.integer({ min: 20, max: 120 }),
        (paragraphs, maxChars) => {
          // Words are unique (w0, w1, …), so an overlap can never be mistaken for real text.
          let n = 0;
          const text = paragraphs
            .map((lengths) => lengths.map((len) => `w${String(n++)}${'a'.repeat(len)}`).join(' '))
            .join('\n\n');
          const overlapChars = Math.floor(maxChars / 3);
          const joined = joinChunks(chunkText(text, { maxChars, overlapChars }), overlapChars);
          expect(squash(joined)).toBe(squash(text));
        },
      ),
    );
  });
});
