import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_CSV_BYTES,
  MAX_CSV_COLUMNS,
  MAX_CSV_FIELD_CHARS,
  MAX_CSV_ROWS,
  parseCsv,
} from './csv.js';

function refusal(input: string): { message: string; details: unknown } {
  const result = parseCsv(input);
  if (result.ok) throw new Error('expected a refusal');
  expect(result.error.code).toBe('VALIDATION_FAILED');
  return { message: result.error.message, details: result.error.details };
}

/** RFC 4180: a field with a comma, quote or line break is quoted, quotes doubled. */
const quote = (field: string): string =>
  /[",\r\n]/u.test(field) || field.startsWith(' ') ? `"${field.replaceAll('"', '""')}"` : field;

describe('parseCsv', () => {
  it('reads a header and rows, lower-casing and trimming header names', () => {
    expect(parseCsv(' Rating ,DATE\n5,2026-12-01\n4,2026-12-02')).toEqual({
      ok: true,
      value: {
        header: ['rating', 'date'],
        rows: [
          ['5', '2026-12-01'],
          ['4', '2026-12-02'],
        ],
      },
    });
  });

  it('reads quoted fields with commas, doubled quotes and line breaks, and CRLF line ends', () => {
    const result = parseCsv('text,rating\r\n"ดี, มาก ""จริง""\nค่ะ",5\r\n"",4\r\n');
    expect(result).toEqual({
      ok: true,
      value: {
        header: ['text', 'rating'],
        rows: [
          ['ดี, มาก "จริง"\nค่ะ', '5'],
          ['', '4'],
        ],
      },
    });
  });

  it('skips blank lines, a lone CR line end and a leading byte-order mark', () => {
    expect(parseCsv('﻿a,b\n\n1,2\r3,4\n\n')).toEqual({
      ok: true,
      value: {
        header: ['a', 'b'],
        rows: [
          ['1', '2'],
          ['3', '4'],
        ],
      },
    });
  });

  it('keeps a quote inside an unquoted field as text', () => {
    expect(parseCsv('a,b\nx"y,2')).toEqual({
      ok: true,
      value: { header: ['a', 'b'], rows: [['x"y', '2']] },
    });
  });

  it('reads a trailing empty field at the end of the file', () => {
    expect(parseCsv('a,b\n1,')).toEqual({
      ok: true,
      value: { header: ['a', 'b'], rows: [['1', '']] },
    });
  });

  it('refuses empty files, files with only a header and duplicate header names', () => {
    expect(refusal('').message).toBe('Invalid CSV: the file is empty');
    expect(refusal('\n\n').message).toBe('Invalid CSV: the file is empty');
    expect(refusal('a,b\n').message).toBe('Invalid CSV: there are no data rows');
    expect(refusal('a, A\n1,2').message).toBe('Invalid CSV: duplicate column names');
  });

  it('refuses ragged rows and names the row', () => {
    expect(refusal('a,b\n1,2\n3')).toEqual({
      message: 'Invalid CSV: a row has a different number of fields than the header',
      details: { field: 'csv', row: 3 },
    });
  });

  it('refuses broken quoting', () => {
    expect(refusal('a\n"open').message).toBe('Invalid CSV: a quoted field is not closed');
    expect(refusal('a,b\n"x"y,2').message).toBe('Invalid CSV: text after a closing quote');
    expect(parseCsv('a,b\n"x",2')).toMatchObject({ ok: true });
    expect(parseCsv('a\n"x"\r\n')).toMatchObject({ ok: true });
    expect(parseCsv('a\n"x"')).toMatchObject({ ok: true });
  });

  it('refuses files over the byte limit, counting UTF-8 bytes', () => {
    expect(refusal(`a\n${'x'.repeat(MAX_CSV_BYTES)}`)).toEqual({
      message: `Invalid CSV: larger than ${String(MAX_CSV_BYTES)} bytes`,
      details: { field: 'csv', maxBytes: MAX_CSV_BYTES },
    });
    // Thai letters are three bytes each in UTF-8.
    expect(refusal(`a\n${'ก'.repeat(MAX_CSV_BYTES / 3 + 1)}`).message).toContain('larger than');
  });

  it('refuses more rows than the limit and accepts exactly the limit', () => {
    const rows = (n: number) => `a\n${Array.from({ length: n }, () => '1').join('\n')}`;
    expect(parseCsv(rows(MAX_CSV_ROWS))).toMatchObject({ ok: true });
    expect(refusal(rows(MAX_CSV_ROWS + 1))).toEqual({
      message: `Invalid CSV: more than ${String(MAX_CSV_ROWS)} rows`,
      details: { field: 'csv', maxRows: MAX_CSV_ROWS },
    });
  });

  it('refuses more columns than the limit and accepts exactly the limit', () => {
    const row = (n: number) => Array.from({ length: n }, (_, i) => `c${String(i)}`).join(',');
    expect(parseCsv(`${row(MAX_CSV_COLUMNS)}\n${row(MAX_CSV_COLUMNS)}`)).toMatchObject({
      ok: true,
    });
    expect(refusal(`${row(MAX_CSV_COLUMNS + 1)}\n1`).message).toBe(
      `Invalid CSV: more than ${String(MAX_CSV_COLUMNS)} columns`,
    );
  });

  it('refuses a field longer than the limit and accepts one at it', () => {
    expect(parseCsv(`a\n${'x'.repeat(MAX_CSV_FIELD_CHARS)}`)).toMatchObject({ ok: true });
    expect(refusal(`a\n${'x'.repeat(MAX_CSV_FIELD_CHARS + 1)}`).message).toBe(
      `Invalid CSV: a field is longer than ${String(MAX_CSV_FIELD_CHARS)} characters`,
    );
  });

  it('reads back any table written with RFC 4180 quoting', () => {
    const field = fc.string({ unit: fc.constantFrom('a', 'ก', ',', '"', '\n', '\r\n', ' ', '1') });
    const headerName = fc.stringMatching(/^[a-z]{1,6}$/u);
    fc.assert(
      fc.property(
        fc.uniqueArray(headerName, { minLength: 1, maxLength: 5 }).chain((header) =>
          fc.tuple(
            fc.constant(header),
            fc.array(fc.array(field, { minLength: header.length, maxLength: header.length }), {
              minLength: 1,
              maxLength: 8,
            }),
          ),
        ),
        fc.constantFrom('\n', '\r\n'),
        ([header, rows], end) => {
          // A row of one empty field is a blank line: give it content so it stays a row.
          const kept = rows.map((row) => (row.length === 1 && row[0] === '' ? ['x'] : row));
          const text = [header, ...kept].map((row) => row.map(quote).join(',')).join(end);
          expect(parseCsv(text)).toEqual({ ok: true, value: { header, rows: kept } });
        },
      ),
    );
  });
});
