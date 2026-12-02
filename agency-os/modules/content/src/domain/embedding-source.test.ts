import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { embeddingSource, MAX_EMBED_SOURCE_CHARS, truncateUnits } from './embedding-source.js';

const keep = (text: string) => text;

describe('embeddingSource', () => {
  it('joins title, hook and body in order with blank lines, skipping empty parts', () => {
    expect(embeddingSource({ title: ' หัวข้อ ', hook: 'นอนไม่หลับ?', body: 'เนื้อหา' }, keep).text).toBe(
      'หัวข้อ\n\nนอนไม่หลับ?\n\nเนื้อหา',
    );
    expect(embeddingSource({ title: 'หัวข้อ', hook: null, body: '' }, keep).text).toBe('หัวข้อ');
    expect(embeddingSource({ title: 'หัวข้อ', hook: '  ', body: 'b' }, keep).text).toBe(
      'หัวข้อ\n\nb',
    );
  });

  it('redacts before hashing, so the hash is of what the provider receives', () => {
    const redact = (text: string) => text.replaceAll('081-234-5678', '[phone]');
    const source = embeddingSource(
      { title: 'โทร 081-234-5678', hook: null, body: 'จองเลย' },
      redact,
    );
    expect(source.text).toBe('โทร [phone]\n\nจองเลย');
    expect(source.sha256).toBe(
      embeddingSource({ title: 'โทร [phone]', hook: null, body: 'จองเลย' }, keep).sha256,
    );
  });

  it('gives the same hash for the same text and a different one for different text', () => {
    const a = embeddingSource({ title: 'a', hook: null, body: 'x' }, keep);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(embeddingSource({ title: 'a', hook: null, body: 'x' }, keep).sha256).toBe(a.sha256);
    expect(embeddingSource({ title: 'a', hook: null, body: 'y' }, keep).sha256).not.toBe(a.sha256);
  });

  it('caps long posts at the embedder limit, keeping the opening', () => {
    const body = 'ก'.repeat(MAX_EMBED_SOURCE_CHARS * 2);
    const source = embeddingSource({ title: 'T', hook: null, body }, keep);
    expect(source.text).toHaveLength(MAX_EMBED_SOURCE_CHARS);
    expect(source.text.startsWith('T\n\nก')).toBe(true);
  });
});

describe('truncateUnits', () => {
  it('leaves short text alone and never cuts a surrogate pair in half', () => {
    expect(truncateUnits('abc', 5)).toBe('abc');
    expect(truncateUnits('abcdef', 3)).toBe('abc');
    // '😀' is two UTF-16 units; cutting after its first unit drops it whole.
    expect(truncateUnits('ab😀', 3)).toBe('ab');
    expect(truncateUnits('ab😀', 4)).toBe('ab😀');
  });

  it('never exceeds the limit and is always a prefix (property)', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 60 }), fc.nat(80), (text, max) => {
        const cut = truncateUnits(text, max);
        expect(cut.length).toBeLessThanOrEqual(max);
        expect(text.startsWith(cut)).toBe(true);
        expect(cut.isWellFormed()).toBe(true);
      }),
    );
  });
});
