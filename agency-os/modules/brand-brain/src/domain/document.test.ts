import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_CHARS,
  MAX_SOURCE_URI_LENGTH,
  MAX_TITLE_LENGTH,
  prepareDocument,
  validateBrandName,
  type DocumentInput,
} from './document.js';

const input = (overrides: Partial<DocumentInput> = {}): DocumentInput => ({
  kind: 'service_doc',
  title: '  Corporate sound bath  ',
  sourceUri: 'https://example.com/services',
  text: 'Sound bath for teams.\n\nเสียงบำบัดสำหรับองค์กร',
  ...overrides,
});

const fieldOf = (overrides: Partial<DocumentInput>) => {
  const result = prepareDocument(input(overrides));
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('validateBrandName', () => {
  it('trims and accepts 1–200 characters', () => {
    expect(validateBrandName('  Sound Studio ')).toEqual({ ok: true, value: 'Sound Studio' });
    expect(validateBrandName('x'.repeat(200)).ok).toBe(true);
  });

  it('accepts a one-character name', () => {
    expect(validateBrandName('A')).toEqual({ ok: true, value: 'A' });
  });

  it.each(['', '   ', 'x'.repeat(201)])('rejects %j', (name) => {
    const result = validateBrandName(name);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Invalid brand: name must be 1–200 characters',
      details: { field: 'name' },
    });
  });
});

describe('prepareDocument', () => {
  it('normalises, hashes and chunks the text', () => {
    const result = prepareDocument(input());
    expect(result).toEqual({
      ok: true,
      value: {
        kind: 'service_doc',
        title: 'Corporate sound bath',
        sourceUri: 'https://example.com/services',
        contentSha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
        charCount: 'Sound bath for teams.\n\nเสียงบำบัดสำหรับองค์กร'.length,
        chunks: ['Sound bath for teams.\n\nเสียงบำบัดสำหรับองค์กร'],
        redactedItems: 0,
      },
    });
  });

  it("redacts customers' contact numbers from testimonials before hashing and chunking", () => {
    const raw = '"ดีมาก" — คุณ ก. 081-234-5678, line: kanya_k';
    const result = prepareDocument(input({ kind: 'testimonial', text: raw }));
    const expected = '"ดีมาก" — คุณ ก. [redacted-phone], line: [redacted-line-id]';
    expect(result.ok && result.value).toMatchObject({
      chunks: [expected],
      charCount: expected.length,
      redactedItems: 2,
    });
    const same = prepareDocument(input({ kind: 'testimonial', text: expected }));
    // The stored text is the redacted one, so re-ingesting it is recognised as a duplicate.
    expect(result.ok && same.ok && result.value.contentSha256 === same.value.contentSha256).toBe(
      true,
    );
  });

  it("keeps the brand's own phone number and LINE account in its other documents", () => {
    const text = 'จองผ่าน LINE: @hushstudio หรือโทร 02-123-4567';
    for (const kind of ['service_doc', 'faq', 'policy', 'website', 'note']) {
      const result = prepareDocument(input({ kind, text }));
      expect(result.ok && result.value).toMatchObject({ chunks: [text], redactedItems: 0 });
    }
  });

  it('gives the same hash to text that differs only in whitespace', () => {
    const a = prepareDocument(input({ text: 'Sound  bath\r\n\r\n\r\nfor teams' }));
    const b = prepareDocument(input({ text: ' Sound bath\n\nfor teams ' }));
    expect(a.ok && b.ok && a.value.contentSha256 === b.value.contentSha256).toBe(true);
  });

  it('gives different hashes to different text', () => {
    const a = prepareDocument(input({ text: 'one' }));
    const b = prepareDocument(input({ text: 'two' }));
    expect(a.ok && b.ok && a.value.contentSha256 !== b.value.contentSha256).toBe(true);
  });

  it('omits the source when none is given', () => {
    const { sourceUri: _sourceUri, ...withoutSource } = input();
    const result = prepareDocument(withoutSource);
    expect(result.ok && 'sourceUri' in result.value).toBe(false);
  });

  it('accepts every documented kind', () => {
    for (const kind of DOCUMENT_KINDS) expect(prepareDocument(input({ kind })).ok).toBe(true);
  });

  it('accepts a one-character title', () => {
    expect(prepareDocument(input({ title: 'A' })).ok).toBe(true);
  });

  it.each([
    [
      { kind: 'brochure' },
      'kind must be one of service_doc, website, faq, testimonial, policy, note',
    ],
    [{ title: '' }, 'title must be 1–300 characters'],
    [{ sourceUri: 'ftp://example.com' }, 'sourceUri must be an absolute https URL'],
    [{ text: '   ' }, 'text must not be blank'],
    [{ text: 'x'.repeat(MAX_DOCUMENT_CHARS + 1) }, 'text must be at most 1000000 characters'],
    [{ text: 'x'.repeat(MAX_DOCUMENT_CHARS * 2 + 1) }, 'text must be at most 1000000 characters'],
  ])('explains the problem %#', (overrides, message) => {
    const result = prepareDocument(input(overrides));
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: `Invalid brand document: ${message}`,
    });
  });

  it('accepts limits exactly at their maximum', () => {
    expect(prepareDocument(input({ title: 'x'.repeat(MAX_TITLE_LENGTH) })).ok).toBe(true);
    const uri = `https://example.com/${'a'.repeat(MAX_SOURCE_URI_LENGTH - 20)}`;
    expect(prepareDocument(input({ sourceUri: uri })).ok).toBe(true);
    expect(prepareDocument(input({ text: 'x'.repeat(MAX_DOCUMENT_CHARS) })).ok).toBe(true);
  });

  it.each<[string, Partial<DocumentInput>]>([
    ['kind', { kind: 'brochure' }],
    ['title', { title: '   ' }],
    ['title', { title: 'x'.repeat(MAX_TITLE_LENGTH + 1) }],
    ['sourceUri', { sourceUri: 'http://example.com' }],
    ['sourceUri', { sourceUri: 'javascript:alert(1)' }],
    ['sourceUri', { sourceUri: 'not a url' }],
    ['sourceUri', { sourceUri: `https://example.com/${'a'.repeat(MAX_SOURCE_URI_LENGTH)}` }],
    ['text', { text: ' \n\t​ ' }],
    ['text', { text: 'x'.repeat(MAX_DOCUMENT_CHARS + 1) }],
    ['text', { text: ' '.repeat(MAX_DOCUMENT_CHARS * 2 + 1) }],
  ])('rejects an invalid %s', (field, overrides) => {
    expect(fieldOf(overrides)).toBe(field);
  });
});
