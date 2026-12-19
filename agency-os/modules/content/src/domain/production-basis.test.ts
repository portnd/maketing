import { describe, expect, it } from 'vitest';
import {
  basisAgain,
  checkBasis,
  DEFAULT_BASIS,
  PRODUCTION_BASES,
  PRODUCTION_BASIS_IDS,
} from './production-basis.js';

describe('production bases', () => {
  it('starts from a template unless someone asks for a piece made new', () => {
    expect(PRODUCTION_BASIS_IDS).toEqual(['template', 'new']);
    expect(DEFAULT_BASIS).toBe('template');
  });

  it('names each choice in Thai, and says what happens when no template fits', () => {
    expect(PRODUCTION_BASES.map(({ id, label, short }) => [id, label, short])).toEqual([
      ['template', 'แม่แบบ', 'จากแม่แบบ'],
      ['new', 'สร้างใหม่ทั้งหมด', 'สร้างใหม่'],
    ]);
    expect(PRODUCTION_BASES[0].hint).toBe('ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่');
    expect(PRODUCTION_BASES[1].hint).toBeNull();
  });
});

describe('checkBasis', () => {
  it.each(['template', 'new'])('accepts %j', (value) => {
    expect(checkBasis(value)).toEqual({ ok: true, value });
  });

  it.each(['Template', 'scratch', '', ' new'])('refuses %j', (value) => {
    expect(checkBasis(value)).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        details: { field: 'basis', allowed: ['template', 'new'] },
      },
    });
  });
});

describe('basisAgain', () => {
  it('keeps the last starting point, else falls back to the default', () => {
    expect(basisAgain('new')).toBe('new');
    expect(basisAgain('template')).toBe('template');
    expect(basisAgain(null)).toBe(DEFAULT_BASIS);
    expect(basisAgain(undefined)).toBe(DEFAULT_BASIS);
  });
});
