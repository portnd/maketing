import { describe, expect, it } from 'vitest';
import { oneOf, toRole } from './narrow.js';

describe('oneOf', () => {
  it('returns an allowed value', () => {
    expect(oneOf(['active', 'disabled'] as const, 'active', 'status')).toBe('active');
  });

  it('throws without echoing the unexpected value', () => {
    expect(() => oneOf(['active'] as const, 'pwned', 'user status')).toThrow(
      'Unexpected user status value from database',
    );
  });
});

describe('toRole', () => {
  it('returns a known role', () => {
    expect(toRole('client_admin')).toBe('client_admin');
  });

  it('throws on an unknown role', () => {
    expect(() => toRole('root')).toThrow('Unexpected membership role value from database');
  });
});
