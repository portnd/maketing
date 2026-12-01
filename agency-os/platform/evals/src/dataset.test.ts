import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseDataset } from './dataset.js';

const schemas = { input: z.object({ text: z.string() }), expected: z.enum(['pass', 'fail']) };
const line = (value: unknown) => JSON.stringify(value);

describe('parseDataset', () => {
  it('parses cases, defaults tags and skips blank and comment lines', () => {
    const jsonl = [
      '// claims checker golden set',
      line({ id: 'c-001', input: { text: 'ผ่อนคลาย' }, expected: 'pass' }),
      '',
      line({ id: 'c_002', input: { text: 'รักษาโรค' }, expected: 'fail', tags: ['medical'] }),
    ].join('\n');
    expect(parseDataset(jsonl, schemas)).toEqual({
      ok: true,
      value: [
        { id: 'c-001', input: { text: 'ผ่อนคลาย' }, expected: 'pass', tags: [] },
        { id: 'c_002', input: { text: 'รักษาโรค' }, expected: 'fail', tags: ['medical'] },
      ],
    });
  });

  it('returns an empty list for an empty file', () => {
    expect(parseDataset('\n\n', schemas)).toEqual({ ok: true, value: [] });
  });

  it.each([
    ['invalid JSON', '{nope', /line 1: not valid JSON/],
    ['a bad id', line({ id: 'Bad Id', input: { text: 'x' }, expected: 'pass' }), /line 1: id/],
    [
      'a wrong expected value',
      line({ id: 'a', input: { text: 'x' }, expected: 'maybe' }),
      /line 1: expected/,
    ],
    [
      'an input that fails its schema',
      line({ id: 'a', input: {}, expected: 'pass' }),
      /line 1: input\.text/,
    ],
    [
      'an unknown field',
      line({ id: 'a', input: { text: 'x' }, expected: 'pass', note: 'x' }),
      /line 1/,
    ],
    [
      'a bad tag',
      line({ id: 'a', input: { text: 'x' }, expected: 'pass', tags: ['Bad Tag'] }),
      /tags/,
    ],
  ])('rejects %s with the line number', (_label, jsonl, message) => {
    const result = parseDataset(jsonl, schemas);
    expect(result.ok ? undefined : result.error.message).toMatch(message);
  });

  it('rejects duplicate ids', () => {
    const jsonl = [
      line({ id: 'a', input: { text: 'x' }, expected: 'pass' }),
      line({ id: 'a', input: { text: 'y' }, expected: 'fail' }),
    ].join('\n');
    const result = parseDataset(jsonl, schemas);
    expect(result.ok ? undefined : result.error).toMatchObject({
      message: expect.stringMatching(/line 2: duplicate id a/) as string,
      details: { line: 2 },
    });
  });
});
