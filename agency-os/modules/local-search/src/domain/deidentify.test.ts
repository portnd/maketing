import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deidentifyReviewText,
  HANDLE_PLACEHOLDER,
  looksPersonal,
  NAME_PLACEHOLDER,
  nameParts,
} from './deidentify.js';

const N = NAME_PLACEHOLDER;
const H = HANDLE_PLACEHOLDER;

/** The text with every placeholder turned into a space, so leftovers cannot join up. */
const withoutPlaceholders = (text: string): string =>
  text.replaceAll(/\[redacted-[a-z-]+\]/gu, ' ');

const thaiLetter = fc.constantFrom(...Array.from('กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'));
const latinLower = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyz'));
const latinUpper = fc.constantFrom(...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ'));
const thaiWord = fc.array(thaiLetter, { minLength: 1, maxLength: 8 }).map((c) => c.join(''));
const latinWord = fc.array(latinLower, { minLength: 1, maxLength: 8 }).map((c) => c.join(''));

describe('nameParts', () => {
  it('gives the whole name, then each part of two or more characters, longest first', () => {
    expect(nameParts('  Somchai   Jaidee ')).toEqual(['Somchai Jaidee', 'Somchai', 'Jaidee']);
    expect(nameParts('A. Bo, (Cee)')).toEqual(['A. Bo, (Cee)', 'Cee', 'Bo']);
    expect(nameParts('สมชาย ใจดี')).toEqual(['สมชาย ใจดี', 'สมชาย', 'ใจดี']);
  });

  it('gives nothing for a blank name and the name once when it has one part', () => {
    expect(nameParts('   ')).toEqual([]);
    expect(nameParts('')).toEqual([]);
    expect(nameParts('Pim')).toEqual(['Pim']);
    expect(nameParts('P')).toEqual(['P']);
  });
});

describe('deidentifyReviewText', () => {
  it('removes structured identifiers through Brand Brain and counts them', () => {
    const result = deidentifyReviewText('โทร 0812345678 หรือ somchai.test@example.com นะคะ');
    expect(result.text).toBe('โทร [redacted-phone] หรือ [redacted-email] นะคะ');
    expect(result.redactedItems).toBe(2);
  });

  it("removes the reviewer's whole name and its parts, Latin parts only as whole words", () => {
    const result = deidentifyReviewText(
      'Anon Pattana came. anon liked it. Anonymous staff were kind to Pattana.',
      'Anon Pattana',
    );
    expect(result.text).toBe(`${N} came. ${N} liked it. Anonymous staff were kind to ${N}.`);
    expect(result.redactedItems).toBe(3);
  });

  it('removes Thai name parts anywhere in the text', () => {
    const result = deidentifyReviewText('สมหญิงมาใช้บริการ ใจงามมาก', 'สมหญิง ใจงาม');
    expect(result.text).toBe(`${N}มาใช้บริการ ${N}มาก`);
    expect(result.redactedItems).toBe(2);
  });

  it('keeps a Latin part glued to letters or digits, and removes it next to Thai text', () => {
    expect(deidentifyReviewText('Bob2 Bobby xBob Bob', 'Bob').text).toBe(`Bob2 Bobby xBob ${N}`);
    expect(deidentifyReviewText('สวัสดีBobครับ', 'Bob').text).toBe(`สวัสดี${N}ครับ`);
  });

  it('removes a Thai name after a title, keeping the title', () => {
    expect(deidentifyReviewText('คุณ สมศรี ใจดีมาก').text).toBe(`คุณ ${N} ใจดีมาก`);
    expect(deidentifyReviewText('ขอบคุณนางสาว  มาลีค่ะ').text).toBe('ขอบคุณนางสาว  มาลีค่ะ');
    expect(deidentifyReviewText('ประทับใจ นางสาว มาลี').text).toBe(`ประทับใจ นางสาว ${N}`);
    expect(deidentifyReviewText('น.ส. มาลี และ ด.ช. ต้น').text).toBe(`น.ส. ${N} และ ด.ช. ${N}`);
    expect(deidentifyReviewText('(นาย สมปอง)').redactedItems).toBe(1);
  });

  it('leaves a title alone when no name follows it', () => {
    for (const text of ['ขอบคุณ มากค่ะ', 'คุณภาพดี', 'คุณ 5 ดาว', 'คุณ', 'คุณ ', 'นาย.ก']) {
      expect(deidentifyReviewText(text)).toEqual({ text, redactedItems: 0 });
    }
  });

  it('removes a capitalised Latin name and surname after a title', () => {
    expect(deidentifyReviewText('Mr. John Smith fixed it').text).toBe(`Mr. ${N} fixed it`);
    expect(deidentifyReviewText('Thanks Khun Somchai!').text).toBe(`Thanks Khun ${N}!`);
    expect(deidentifyReviewText('khun Ploy and Dr Wee').text).toBe(`khun ${N} and Dr ${N}`);
    expect(deidentifyReviewText('Mrs  Ann  lives here').text).toBe(`Mrs  ${N}  lives here`);
    expect(deidentifyReviewText('Ms Kate x').redactedItems).toBe(1);
  });

  it('leaves Latin titles alone without a capitalised name or inside a word', () => {
    for (const text of [
      'Mr. smith',
      'Mr. A came',
      'Mr.John',
      'Mrx Bob',
      'Dr',
      'Mister Bob',
      'aMr Bob',
      'x.Mr Bob',
      'Mr 1',
    ]) {
      expect(deidentifyReviewText(text)).toEqual({ text, redactedItems: 0 });
    }
  });

  it('removes social handles but not an at sign alone or inside a token', () => {
    expect(deidentifyReviewText('ตามไปที่ @ploy.p_1 นะ').text).toBe(`ตามไปที่ ${H} นะ`);
    expect(deidentifyReviewText('(@ab)').text).toBe(`(${H})`);
    for (const text of ['@ a', '@a', 'a@bc', 'x_@abc', '1@abc', '.@abc']) {
      expect(deidentifyReviewText(text)).toEqual({ text, redactedItems: 0 });
    }
  });

  it('counts every removed item across all steps', () => {
    const result = deidentifyReviewText('Pim โทร 0812345678 คุณ สมศรี @pim.official Mr Tom', 'Pim');
    expect(result.text).toBe(`${N} โทร [redacted-phone] คุณ ${N} ${H} Mr ${N}`);
    expect(result.redactedItems).toBe(5);
  });

  it('never keeps a Latin part of the reviewer name as a word', () => {
    const part = fc
      .tuple(latinUpper, fc.array(latinLower, { minLength: 2, maxLength: 7 }))
      .map(([first, rest]) => first + rest.join(''));
    fc.assert(
      fc.property(
        fc.array(part, { minLength: 1, maxLength: 3 }),
        fc.array(fc.oneof(thaiWord, fc.constant('NAME'), fc.constant('name_lower')), {
          minLength: 1,
          maxLength: 12,
        }),
        (parts, slots) => {
          const name = parts.join(' ');
          const text = slots
            .map((slot, i) => {
              const chosen = parts[i % parts.length] ?? '';
              if (slot === 'NAME') return chosen;
              if (slot === 'name_lower') return chosen.toLowerCase();
              return slot;
            })
            .join(' ');
          const out = withoutPlaceholders(deidentifyReviewText(text, name).text).toLowerCase();
          for (const word of out.split(/[^a-z0-9]+/u)) {
            expect(parts.map((p) => p.toLowerCase())).not.toContain(word);
          }
        },
      ),
    );
  });

  it('never keeps a Thai part of the reviewer name anywhere', () => {
    const part = fc.array(thaiLetter, { minLength: 2, maxLength: 6 }).map((c) => c.join(''));
    fc.assert(
      fc.property(
        fc.array(part, { minLength: 1, maxLength: 3 }),
        fc.array(fc.oneof(latinWord, fc.constant('NAME'), thaiWord), {
          minLength: 1,
          maxLength: 12,
        }),
        (parts, slots) => {
          const name = parts.join(' ');
          const text = slots
            .map((slot, i) => (slot === 'NAME' ? (parts[i % parts.length] ?? '') : slot))
            .join('');
          const out = withoutPlaceholders(deidentifyReviewText(text, name).text);
          for (const p of parts) expect(out).not.toContain(p);
        },
      ),
    );
  });

  it('never keeps a Thai mobile number or an email written into the text', () => {
    const phone = fc
      .tuple(
        fc.constantFrom('06', '08', '09'),
        fc.array(fc.integer({ min: 0, max: 9 }), {
          minLength: 8,
          maxLength: 8,
        }),
      )
      .map(([prefix, digits]) => prefix + digits.join(''));
    const email = fc.tuple(latinWord, latinWord).map(([local, domain]) => `${local}@${domain}.com`);
    fc.assert(
      fc.property(
        fc.array(thaiWord, { maxLength: 4 }),
        fc.oneof(phone, email),
        fc.array(thaiWord, { maxLength: 4 }),
        (before, identifier, after) => {
          const text = [...before, identifier, ...after].join(' ');
          const result = deidentifyReviewText(text);
          expect(result.text).not.toContain(identifier);
          expect(result.redactedItems).toBeGreaterThanOrEqual(1);
        },
      ),
    );
  });

  it('removes a LINE ID glued to a handle in one call (fast-check counterexample)', () => {
    const result = deidentifyReviewText('@ployไลน์aaa');
    expect(result).toEqual({
      text: `${HANDLE_PLACEHOLDER}ไลน์[redacted-line-id]`,
      redactedItems: 2,
    });
  });

  it('removes every link of a long chain of handles and glued LINE IDs', () => {
    const links = Array.from({ length: 12 }, (_, i) => `@h${String(i)}xไลน์id${String(i)}x`);
    const result = deidentifyReviewText(links.join(''));
    expect(result.redactedItems).toBe(24);
    expect(result.text).not.toMatch(/h\dx|id\dx|@/u);
    expect(deidentifyReviewText(result.text)).toEqual({ text: result.text, redactedItems: 0 });
  });

  it('changes nothing the second time (without a reviewer name)', () => {
    const token = fc.oneof(
      thaiWord,
      latinWord,
      fc.constantFrom('คุณ', 'นาย', 'Mr.', 'Khun', 'John', 'Smith', '@', '@ploy', 'ไลน์', 'line'),
      fc.constantFrom('0812345678', 'a.b@example.co.th', '3,800', '.', '!', ':'),
    );
    fc.assert(
      fc.property(
        fc.array(token, { maxLength: 15 }),
        fc.constantFrom(' ', '', '  '),
        (tokens, glue) => {
          const once = deidentifyReviewText(tokens.join(glue)).text;
          expect(deidentifyReviewText(once)).toEqual({ text: once, redactedItems: 0 });
        },
      ),
    );
  });

  it('leaves text with no identifier, title, handle or at sign unchanged', () => {
    // No ค, น or ด: no Thai title (คุณ, นาย, นาง, น.ส., ด.ช.) and no LINE label (ไลน์) can form.
    const safe = fc.constantFrom(...Array.from('กขงจฉชซญฎฏฐฑฒณตถทธบปผฝพฟภมยรลวศษสหฬอฮะาิีึืุู่้๊๋ ,!?'));
    fc.assert(
      fc.property(
        fc.array(safe, { maxLength: 60 }).map((c) => c.join('')),
        (text) => {
          expect(deidentifyReviewText(text)).toEqual({ text, redactedItems: 0 });
        },
      ),
    );
  });
});

describe('looksPersonal', () => {
  it('flags structured identifiers and handles', () => {
    expect(looksPersonal('โทร 0812345678')).toBe(true);
    expect(looksPersonal('mail a.b@example.com')).toBe(true);
    expect(looksPersonal('ทักมาที่ @sonora.th')).toBe(true);
  });

  it('passes text that names a channel without a number or handle', () => {
    expect(looksPersonal('กรุณาติดต่อเราทางไลน์ของร้าน')).toBe(false);
    expect(looksPersonal('ราคา 3,800 บาท')).toBe(false);
  });
});
