import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * A strict RFC 4180 CSV reader for review exports: one pass over the text, quoted fields with
 * doubled quotes, CRLF or LF line ends, a header row. Bounded before it starts (bytes, rows,
 * columns, field length), so a hostile upload costs at most linear time and fixed memory.
 */

export const MAX_CSV_BYTES = 1_048_576;
export const MAX_CSV_ROWS = 2_000;
export const MAX_CSV_COLUMNS = 30;
export const MAX_CSV_FIELD_CHARS = 10_000;

export interface CsvTable {
  /** Header names, trimmed and lower-cased. */
  readonly header: readonly string[];
  /** Data rows, each as long as the header. */
  readonly rows: readonly (readonly string[])[];
}

function refused(message: string, details: Readonly<Record<string, unknown>> = {}): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid CSV: ${message}`, {
    details: { field: 'csv', ...details },
  });
}

/** Splits the text into records of fields; quotes only open at the start of a field. */
function records(text: string): Result<string[][], AppError> {
  const out: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  let i = 0;
  const endField = (): Result<void, AppError> => {
    if (field.length > MAX_CSV_FIELD_CHARS) {
      return err(refused(`a field is longer than ${String(MAX_CSV_FIELD_CHARS)} characters`));
    }
    record.push(field);
    field = '';
    fieldStarted = false;
    if (record.length > MAX_CSV_COLUMNS) {
      return err(refused(`more than ${String(MAX_CSV_COLUMNS)} columns`));
    }
    return ok(undefined);
  };
  const endRecord = (): Result<void, AppError> => {
    const ended = endField();
    if (!ended.ok) return ended;
    // A blank line is not a record.
    if (!(record.length === 1 && record[0] === '')) out.push(record);
    record = [];
    if (out.length > MAX_CSV_ROWS + 1) {
      return err(refused(`more than ${String(MAX_CSV_ROWS)} rows`, { maxRows: MAX_CSV_ROWS }));
    }
    return ok(undefined);
  };
  while (i < text.length) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (char === '"') {
        quoted = false;
        i += 1;
        if (i < text.length && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') {
          return err(refused('text after a closing quote'));
        }
        continue;
      }
      field += char;
      i += 1;
      continue;
    }
    if (char === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      i += 1;
      continue;
    }
    if (char === ',') {
      const ended = endField();
      if (!ended.ok) return ended;
      i += 1;
      continue;
    }
    if (char === '\n' || char === '\r') {
      const ended = endRecord();
      if (!ended.ok) return ended;
      i += char === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += char;
    fieldStarted = true;
    i += 1;
  }
  if (quoted) return err(refused('a quoted field is not closed'));
  if (field !== '' || record.length > 0) {
    const ended = endRecord();
    if (!ended.ok) return ended;
  }
  return ok(out);
}

/**
 * Parses an export with a header row. Refuses empty files, oversized ones, rows whose length
 * differs from the header and duplicate header names. A leading byte-order mark is ignored.
 */
export function parseCsv(input: string): Result<CsvTable, AppError> {
  if (new TextEncoder().encode(input).length > MAX_CSV_BYTES) {
    return err(refused(`larger than ${String(MAX_CSV_BYTES)} bytes`, { maxBytes: MAX_CSV_BYTES }));
  }
  const text = input.startsWith('﻿') ? input.slice(1) : input;
  const parsed = records(text);
  if (!parsed.ok) return parsed;
  const [head, ...rows] = parsed.value;
  if (head === undefined) return err(refused('the file is empty'));
  const header = head.map((name) => name.trim().toLowerCase());
  if (new Set(header).size !== header.length) return err(refused('duplicate column names'));
  if (rows.length === 0) return err(refused('there are no data rows'));
  const ragged = rows.findIndex((row) => row.length !== header.length);
  if (ragged !== -1) {
    return err(
      refused('a row has a different number of fields than the header', { row: ragged + 2 }),
    );
  }
  return ok({ header, rows });
}
