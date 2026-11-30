import { afterEach, describe, expect, it, vi } from 'vitest';
import { systemClock } from './clock.js';

describe('systemClock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the current wall-clock time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T03:00:00.000Z'));
    expect(systemClock.now().toISOString()).toBe('2026-12-01T03:00:00.000Z');
  });

  it('returns a fresh Date on every call', () => {
    expect(systemClock.now()).not.toBe(systemClock.now());
  });
});
