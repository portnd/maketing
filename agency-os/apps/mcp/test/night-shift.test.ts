import { describe, expect, it } from 'vitest';
import { nightShiftPrompt, workerBrief } from '../src/night-shift.js';

const shift = { clipsAtOnce: 2, ideasAtOnce: 3, stopAt: '06:00', folder: '/night' };

describe('night shift', () => {
  it('caps the workers and keeps every piece away from clients', () => {
    const text = nightShiftPrompt(shift);
    expect(text).toContain('At most 2 workers on make and fix orders at once');
    expect(text).toContain('at most 3 on idea orders');
    expect(text).toContain('After 06:00 local time start no new worker');
    expect(text).toContain('Never send anything to a client');
    expect(text).toContain('Never take an order yourself');
    expect(text).toContain('/night/<today>.md');
    expect(text).toContain('tokens');
  });

  it('gives each worker the trial brief with its own kinds and folder', () => {
    const brief = workerBrief('["make","fix"]', '/night/w1', 'Use the wrapper.');
    expect(brief).toContain('kinds ["make","fix"]');
    expect(brief).toContain('Work only in /night/w1');
    expect(brief).toContain('Use the wrapper.');
    expect(brief).toContain('use no skill');
    expect(brief).toContain('do not use Google Flow');
  });
});
