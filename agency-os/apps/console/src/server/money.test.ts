import { describe, expect, it } from 'vitest';
import { minorDigits, toMajorUnits } from './money';

describe('minorDigits', () => {
  it.each([
    ['THB', 2],
    ['USD', 2],
    ['JPY', 0],
    ['KWD', 3],
  ])('%s has %i digits after the point', (currency, digits) => {
    expect(minorDigits(currency)).toBe(digits);
  });

  it('assumes two digits for a code Intl does not accept', () => {
    expect(minorDigits('not-a-currency')).toBe(2);
  });
});

describe('toMajorUnits', () => {
  it('turns satang into baht and leaves zero-digit currencies alone', () => {
    expect(String(toMajorUnits(150_050, 'THB'))).toBe('1500.5');
    expect(String(toMajorUnits(1, 'THB'))).toBe('0.01');
    expect(toMajorUnits(-2_500, 'THB')).toBe(-25);
    expect(toMajorUnits(1_200, 'JPY')).toBe(1_200);
  });
});
