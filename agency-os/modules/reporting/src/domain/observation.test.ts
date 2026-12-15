import { describe, expect, it } from 'vitest';
import { validateObservation, type ObservationInput } from './observation.js';
import type { LocalDate } from './period.js';

const today = '2026-12-14' as LocalDate;
const followers: ObservationInput = {
  metric: 'facebook_followers',
  from: '2026-12-14',
  value: 1_250,
  source: 'public_page',
  sourceUrl: 'https://www.facebook.com/example',
};
const field = (input: ObservationInput) => {
  const result = validateObservation(input, today);
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('validateObservation', () => {
  it('records a level on one day and a flow over a range', () => {
    expect(validateObservation(followers, today)).toEqual({
      ok: true,
      value: {
        metric: 'facebook_followers',
        range: { from: '2026-12-14', to: '2026-12-14' },
        value: 1_250,
        source: 'public_page',
        sourceUrl: 'https://www.facebook.com/example',
        note: null,
      },
    });
    const inquiries = validateObservation(
      {
        metric: 'inquiries',
        from: '2026-11-01',
        to: '2026-11-30',
        value: 12,
        source: 'client',
        note: ' from LINE chats ',
      },
      today,
    );
    expect(
      inquiries.ok && [inquiries.value.range, inquiries.value.note, inquiries.value.sourceUrl],
    ).toEqual([{ from: '2026-11-01', to: '2026-11-30' }, 'from LINE chats', null]);
  });

  it('accepts only manual metrics', () => {
    expect(field({ ...followers, metric: 'search_clicks' })).toBe('metric');
  });

  it('checks the dates', () => {
    expect(field({ ...followers, from: '2026-12-32' })).toBe('from');
    expect(field({ ...followers, to: 'tomorrow' })).toBe('to');
    expect(field({ ...followers, to: '2026-12-13' })).toBe('to');
    expect(validateObservation({ ...followers, to: '2026-12-14' }, today).ok).toBe(true);
    const flow = { ...followers, metric: 'inquiries', source: 'team' };
    expect(field({ ...flow, from: '2026-12-10', to: '2026-12-09' })).toBe('to');
    expect(field({ ...flow, from: '2026-12-10', to: '2026-12-15' })).toBe('to');
    expect(field({ ...flow, from: '2024-12-13' })).toBe('from');
    expect(field({ ...flow, from: '2026-09-01', to: '2026-12-02' })).toBe('to');
    expect(validateObservation({ ...flow, from: '2026-09-01', to: '2026-11-30' }, today).ok).toBe(
      true,
    );
  });

  it('checks the value, source, link and note', () => {
    expect(field({ ...followers, value: -1 })).toBe('value');
    expect(field({ ...followers, value: 1.5 })).toBe('value');
    expect(field({ ...followers, value: 1_000_000_000_001 })).toBe('value');
    expect(field({ ...followers, source: 'rumour' })).toBe('source');
    expect(field({ ...followers, sourceUrl: 'http://example.com' })).toBe('sourceUrl');
    expect(field({ ...followers, sourceUrl: `https://example.com/${'a'.repeat(2_048)}` })).toBe(
      'sourceUrl',
    );
    expect(field({ ...followers, sourceUrl: '   ' })).toBe('sourceUrl');
    expect(
      validateObservation({ ...followers, source: 'client', sourceUrl: '   ' }, today).ok,
    ).toBe(true);
    expect(field({ ...followers, note: 'n'.repeat(501) })).toBe('note');
  });
});
