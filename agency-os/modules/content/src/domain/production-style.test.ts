import { describe, expect, it } from 'vitest';
import {
  checkStyle,
  DEFAULT_STYLE,
  PRODUCTION_STYLE_IDS,
  PRODUCTION_STYLES,
  READY_PRODUCTION_STYLES,
  styleAgain,
} from './production-style.js';

describe('production styles', () => {
  it('offers Cutout Poster now and keeps Doodle Room back until it is ready', () => {
    expect(PRODUCTION_STYLE_IDS).toEqual(['cutout-poster', 'doodle-room']);
    expect(READY_PRODUCTION_STYLES).toEqual(['cutout-poster']);
    expect(DEFAULT_STYLE).toBe('cutout-poster');
    expect(READY_PRODUCTION_STYLES).toContain(DEFAULT_STYLE);
  });

  it('names every style in a shape the database accepts', () => {
    for (const style of PRODUCTION_STYLES) {
      expect(style.id).toMatch(/^[a-z][a-z0-9-]{1,39}$/);
      expect(style.label.startsWith(style.name)).toBe(true);
    }
    expect(new Set(PRODUCTION_STYLE_IDS).size).toBe(PRODUCTION_STYLE_IDS.length);
  });
});

describe('checkStyle', () => {
  it('accepts a ready style', () => {
    expect(checkStyle('cutout-poster')).toEqual({ ok: true, value: 'cutout-poster' });
  });

  it.each(['doodle-room', 'vintage', '', 'Cutout-Poster'])('refuses %j', (value) => {
    expect(checkStyle(value)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'style', ready: ['cutout-poster'] } },
    });
  });
});

describe('styleAgain', () => {
  it('keeps the last style while it is ready, else falls back to the default', () => {
    expect(styleAgain('cutout-poster')).toBe('cutout-poster');
    expect(styleAgain('doodle-room')).toBe(DEFAULT_STYLE);
    expect(styleAgain(null)).toBe(DEFAULT_STYLE);
    expect(styleAgain(undefined)).toBe(DEFAULT_STYLE);
  });
});
