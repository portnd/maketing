import { describe, expect, it } from 'vitest';
import { changeLines, tokens, wordDiff } from './word-diff';

describe('tokens', () => {
  it('breaks Thai into words, and the words make the text again', () => {
    const text = 'เจลราคาเดียว 750 บาท';
    const words = tokens(text);
    expect(words.length).toBeGreaterThan(3);
    expect(words.join('')).toBe(text);
  });
});

describe('wordDiff', () => {
  it('marks what was taken out and what was put in, between unchanged words', () => {
    const parts = wordDiff('เจลราคาเดียว 790 บาท', 'เจลราคาเดียว 750 บาท');
    expect(parts).toEqual([
      { kind: 'same', text: 'เจลราคาเดียว ' },
      { kind: 'removed', text: '790' },
      { kind: 'added', text: '750' },
      { kind: 'same', text: ' บาท' },
    ]);
  });

  it('reads the second text back from its parts', () => {
    const before = 'ลายปีใหม่ 5 แบบ\nจองทาง LINE';
    const after = 'ลายปีใหม่ 6 แบบ ทุกสี\nจองทาง LINE หรือโทร';
    const parts = wordDiff(before, after);
    expect(
      parts
        .filter(({ kind }) => kind !== 'removed')
        .map(({ text }) => text)
        .join(''),
    ).toBe(after);
    expect(
      parts
        .filter(({ kind }) => kind !== 'added')
        .map(({ text }) => text)
        .join(''),
    ).toBe(before);
  });

  it('says nothing changed for the same text', () => {
    expect(wordDiff('เหมือนเดิม', 'เหมือนเดิม')).toEqual([{ kind: 'same', text: 'เหมือนเดิม' }]);
    expect(wordDiff('', '')).toEqual([]);
  });

  it('treats a caption too long to compare word by word as rewritten', () => {
    const before = 'ก '.repeat(1_500);
    const after = 'ข '.repeat(1_500);
    expect(wordDiff(before, after)).toEqual([
      { kind: 'removed', text: before },
      { kind: 'added', text: after },
    ]);
  });
});

describe('changeLines', () => {
  it('writes each change as a person would say it', () => {
    expect(changeLines('เจล 790 บาท จองทาง LINE', 'เจล 750 บาท จองทาง LINE')).toEqual([
      'แก้ "790" เป็น "750"',
    ]);
    expect(changeLines('เจล 750 บาท', 'เจล 750 บาท ทุกสี')).toEqual(['เพิ่ม "ทุกสี"']);
    expect(changeLines('เจล 750 บาท ทุกสี', 'เจล 750 บาท')).toEqual(['ลบ "ทุกสี"']);
  });

  it('keeps a change on one line, and leaves out changes of spacing alone', () => {
    expect(changeLines('ก ข', 'ก  ข')).toEqual([]);
    expect(changeLines('เปิด 10 โมง', 'เปิด 10 โมง\nปิด 2 ทุ่ม')).toEqual(['เพิ่ม "ปิด 2 ทุ่ม"']);
  });
});
