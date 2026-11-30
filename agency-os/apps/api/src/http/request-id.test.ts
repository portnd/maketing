import { SequentialIdGenerator } from '@agency-os/testing';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { requestIdGenerator } from './request-id.js';

const request = (headers: Record<string, string | string[]>) =>
  ({ headers }) as unknown as IncomingMessage;

describe('requestIdGenerator', () => {
  const generate = requestIdGenerator(new SequentialIdGenerator());

  it.each(['abcdefgh', 'Root-1-67a.b_c-d', 'x'.repeat(128)])('keeps safe upstream id %j', (id) => {
    expect(generate(request({ 'x-request-id': id }))).toBe(id);
  });

  it.each([
    'short',
    'x'.repeat(129),
    'has space',
    'key=value=pair',
    'new\nline',
    '{"json":1}',
    'ไทยไทยไทยไทย',
  ])('replaces unsafe upstream id %j', (id) => {
    expect(generate(request({ 'x-request-id': id }))).toMatch(/^00000000-0000-7000-8000-/);
  });

  it('generates an id when none or several are supplied', () => {
    expect(generate(request({}))).toMatch(/^00000000-0000-7000-8000-/);
    expect(generate(request({ 'x-request-id': ['a1b2c3d4e5', 'f6g7h8i9j0'] }))).toMatch(
      /^00000000-/,
    );
  });
});
