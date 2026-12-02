import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isThaiNationalId,
  passesLuhn,
  redactPersonalData,
  REDACTION_PLACEHOLDERS as P,
} from './redaction.js';

const none = { email: 0, phone: 0, national_id: 0, card_number: 0, line_id: 0 };

/** A valid Thai national ID for tests: twelve digits plus the computed check digit. */
function nationalId(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (13 - i);
  return `${first12}${String((11 - (sum % 11)) % 10)}`;
}

describe('redactPersonalData', () => {
  it('removes every kind of identifier from a Thai testimonial and counts them', () => {
    const id = nationalId('110170012345');
    const text = `"ประทับใจมาก" — คุณ ป. โทร 081-234-5678 อีเมล pim.s@example.co.th LINE: @pim_99 บัตร ${id} จ่ายด้วย 4111 1111 1111 1111`;
    expect(redactPersonalData(text)).toEqual({
      text: `"ประทับใจมาก" — คุณ ป. โทร ${P.phone} อีเมล ${P.email} LINE: ${P.line_id} บัตร ${P.national_id} จ่ายด้วย ${P.card_number}`,
      counts: { email: 1, phone: 1, national_id: 1, card_number: 1, line_id: 1 },
    });
  });

  it.each([
    ['0812345678', 'mobile without separators', `ติดต่อ ${P.phone} ได้เลย`],
    ['081 234 5678', 'spaces', `ติดต่อ ${P.phone} ได้เลย`],
    ['099-999-9999', 'nines', `ติดต่อ ${P.phone} ได้เลย`],
    ['081--234--5678', 'two separators between groups', `ติดต่อ ${P.phone} ได้เลย`],
    ['02-123-4567', 'Bangkok landline', `ติดต่อ ${P.phone} ได้เลย`],
    ['(02) 123 4567', 'landline with parentheses', `ติดต่อ (${P.phone} ได้เลย`],
    ['+66 81 234 5678', 'international with plus', `ติดต่อ ${P.phone} ได้เลย`],
    ['+66-2-123-4567', 'international landline', `ติดต่อ ${P.phone} ได้เลย`],
    ['66812345678', 'international without plus', `ติดต่อ ${P.phone} ได้เลย`],
    [
      'โทร.081-234-5678',
      'right after the Thai abbreviation for phone',
      `ติดต่อ โทร.${P.phone} ได้เลย`,
    ],
  ])('redacts the phone number %s (%s)', (phone, _label, expected) => {
    expect(redactPersonalData(`ติดต่อ ${phone} ได้เลย`)).toEqual({
      text: expected,
      counts: { ...none, phone: 1 },
    });
  });

  it('redacts a phone number at the very start of the text', () => {
    expect(redactPersonalData('0812345678 โทรได้ทุกวัน').text).toBe(`${P.phone} โทรได้ทุกวัน`);
  });

  it.each([
    ['+0812345678', 'a plus before a national-format number'],
    ['123456789', 'nine digits without a leading zero'],
    ['1234567890', 'ten digits without a leading zero'],
    ['669123456', 'a 66 prefix with too few digits'],
    ['081 - 234 - 5678', 'groups split by more than two separators'],
  ])('does not treat %s as a phone number (%s)', (text) => {
    expect(redactPersonalData(text).counts.phone).toBe(0);
  });

  it.each([
    ['ราคา 3,800 บาท', 'a price with a comma'],
    ['ทุกวันเสาร์ 09:30–10:45 น.', 'times'],
    ['วันที่ 2026-12-01', 'a date'],
    ['รับ 10–40 คน แพ็กเกจ 5 ครั้ง', 'small numbers'],
    ['โทร 1234567', 'a seven-digit number'],
    ['รหัสคำสั่งซื้อ A0812345678', 'digits inside a code'],
    ['https://sonora.example/p/0812345678x', 'digits inside a URL token'],
    ['หมายเลข 1234567890123', 'a 13-digit number that fails both checksums'],
    ['LINE Official Account ของเรา', 'the LINE OA product name'],
    ['ไลน์ ok', 'a too-short handle'],
    ['', 'empty text'],
  ])('keeps %s (%s)', (text) => {
    expect(redactPersonalData(text)).toEqual({ text, counts: none });
  });

  it.each([
    ['ไลน์ somchai_99', `ไลน์ ${P.line_id}`],
    ['line id: somchai.p', `line id: ${P.line_id}`],
    ['ไอดีไลน์ @hush-fan', `ไอดีไลน์ ${P.line_id}`],
    ['LINE：@abc', `LINE：${P.line_id}`],
  ])('replaces only the handle after a LINE label: %s', (text, expected) => {
    expect(redactPersonalData(text).text).toBe(expected);
  });

  it('caps a LINE handle at 30 characters and keeps longer runs as they are', () => {
    const tooLong = `line ${'a'.repeat(31)}`;
    expect(redactPersonalData(tooLong)).toEqual({ text: tooLong, counts: none });
  });

  it('redacts several emails, ignoring an @ that is not part of one', () => {
    const text = 'a@b.co, ทักมาที่ @hush หรือ x.y+z@mail.example.com.';
    expect(redactPersonalData(text)).toEqual({
      text: `${P.email}, ทักมาที่ @hush หรือ ${P.email}.`,
      counts: { ...none, email: 2 },
    });
  });

  it('trims a trailing dot or hyphen from an email domain', () => {
    expect(redactPersonalData('mail a@b.co- or c@d.co. now').text).toBe(
      `mail ${P.email}- or ${P.email}. now`,
    );
  });

  it.each([
    'user@localhost',
    'user@domain.c',
    '@example.com',
    'user@.com',
    'user@exa_mple.com',
    'user@example.c0m',
    'user@example.0om',
  ])('does not treat %s as an email', (text) => {
    expect(redactPersonalData(text).counts.email).toBe(0);
  });

  it('never lets one identifier be counted twice', () => {
    const result = redactPersonalData('mail 0812345678@example.com now');
    expect(result).toEqual({ text: `mail ${P.email} now`, counts: { ...none, email: 1 } });
  });

  it('leaves text without digits, @ or LINE labels untouched (property)', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 300 }).filter((s) => !/[0-9@]|line|ไลน์/i.test(s)),
        (text) => {
          expect(redactPersonalData(text)).toEqual({ text, counts: none });
        },
      ),
    );
  });

  it('is idempotent: redacted text passes through unchanged (property)', () => {
    const pieces = fc.constantFrom(
      'คุณ ป. ',
      'โทร 081-234-5678 ',
      'LINE: @pim_99 ',
      'ไลน์ somchai ',
      'mail a.b@example.co.th ',
      '4111 1111 1111 1111 ',
      'ราคา 3,800 บาท ',
      'online ',
      'line-up ',
    );
    fc.assert(
      fc.property(fc.array(pieces, { maxLength: 12 }), (parts) => {
        const once = redactPersonalData(parts.join('')).text;
        expect(redactPersonalData(once)).toEqual({ text: once, counts: none });
      }),
    );
  });

  it('ignores LINE inside a longer word and handles that do not start with a letter or digit', () => {
    for (const text of ['online-shop', 'pipeline_x', 'line -abc', 'deadline: 2026']) {
      expect(redactPersonalData(text).counts.line_id).toBe(0);
    }
  });

  it('stays linear on hostile input: 4x the input costs well under 16x the time', () => {
    // A ratio, not a wall-clock budget, so the test holds on slow or instrumented runs. Linear
    // work scales about 4x; a quadratic scanner would scale about 16x.
    const hostile = (n: number) =>
      `${'a'.repeat(n)}${'1-'.repeat(n)}${'@a'.repeat(n)}${'line '.repeat(n / 5)}`;
    const time = (n: number) => {
      const input = hostile(n);
      const samples = [0, 1, 2].map(() => {
        const started = performance.now();
        redactPersonalData(input);
        return performance.now() - started;
      });
      return Math.min(...samples);
    };
    time(1_000); // warm up the JIT
    // Alternating rounds, lowest ratio: a busy CI runner (other packages' tests in parallel) can
    // stall one round by seconds, but a quadratic scanner scales about 16x in every round. The
    // sizes stay small because coverage instrumentation makes this loop ~10x slower on CI.
    const ratios = [0, 1, 2, 3, 4].map(() => {
      const small = time(2_500);
      return time(10_000) / small;
    });
    expect(Math.min(...ratios)).toBeLessThan(10);
    // Mutation testing instruments every statement, which slows this test several times over.
  }, 60_000);
});

describe('checksums', () => {
  it('validates Thai national IDs by their check digit', () => {
    const valid = nationalId('310150034567');
    expect(isThaiNationalId(valid)).toBe(true);
    const wrong = `${valid.slice(0, 12)}${String((Number(valid[12]) + 1) % 10)}`;
    expect(isThaiNationalId(wrong)).toBe(false);
    expect(isThaiNationalId('123')).toBe(false);
    expect(isThaiNationalId(`${valid}0`)).toBe(false);
  });

  it('computes the check digit for every remainder, including 0 and 1', () => {
    // Remainders 0 and 1 give check digits 1 and 0; both must round-trip.
    for (const first12 of ['000000000000', '100000000001', '123456789012', '999999999999']) {
      expect(isThaiNationalId(nationalId(first12))).toBe(true);
    }
  });

  it('redacts card numbers of 13 to 19 digits only', () => {
    const luhn = (prefix: string) => {
      for (let check = 0; check <= 9; check += 1) {
        if (passesLuhn(`${prefix}${String(check)}`)) return `${prefix}${String(check)}`;
      }
      throw new Error('unreachable');
    };
    const kinds = (digits: string) => redactPersonalData(`ref ${digits} end`).counts.card_number;
    expect(kinds(luhn('41111111111'))).toBe(0); // 12 digits
    expect(kinds(luhn('411111111111'))).toBe(1); // 13
    expect(kinds(luhn('411111111111111111'))).toBe(1); // 19
    expect(kinds(luhn('4111111111111111111'))).toBe(0); // 20
  });

  it('applies the Luhn check', () => {
    expect(passesLuhn('4111111111111111')).toBe(true);
    expect(passesLuhn('4111111111111112')).toBe(false);
    expect(passesLuhn('79927398713')).toBe(true);
  });
});
