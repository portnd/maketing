import { describe, expect, it } from 'vitest';
import { attachment } from './attachment.js';

const named = (header: string) => decodeURIComponent(header.split("UTF-8''")[1] ?? '');

describe('attachment', () => {
  it('keeps a Thai title and gives old readers an ASCII name', () => {
    const header = attachment('เล็บเจล (ธันวา).zip');
    expect(header).toMatch(/^attachment; filename="content\.zip"; filename\*=UTF-8''[\w%.-]+$/);
    expect(named(header)).toBe('เล็บเจล (ธันวา).zip');
  });

  it('never lets a title break the header or the path', () => {
    const header = attachment('a"\r\nSet-Cookie: x=1; /../b\\c.zip');
    expect(header).not.toMatch(/[\r\n]/);
    expect(named(header)).toBe('a Set-Cookie x=1; .. b c.zip');
    expect(named(attachment('?.zip'))).toBe('content.zip');
    expect(named(attachment('plain'))).toBe('plain');
  });

  it('cuts a long title without splitting a character', () => {
    expect(Array.from(named(attachment(`${'💅'.repeat(200)}.zip`)))).toHaveLength(124);
  });
});
