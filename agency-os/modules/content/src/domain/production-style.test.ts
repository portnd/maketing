import { describe, expect, it } from 'vitest';
import {
  checkStyle,
  DEFAULT_STYLE,
  PRODUCTION_STYLE_IDS,
  PRODUCTION_STYLES,
  READY_PRODUCTION_STYLES,
  STYLE_WORLDS,
  styleAgain,
  styleWorld,
} from './production-style.js';

const NINE = [
  'cutout-poster',
  'doodle-room',
  'cover-story',
  'swatch-deck',
  'photo-pinboard',
  'grid-reveal',
  'type-beat',
  'chat-bubble',
  'film-strip',
];

/** Only Cutout Poster ready, as before 19 Dec 2026: how a planned style is refused. */
const ONLY_CUTOUT = ['cutout-poster'] as const;

describe('production styles', () => {
  it('offers all nine styles, Cutout Poster first and by default (founder, 19 Dec 2026)', () => {
    expect(PRODUCTION_STYLE_IDS).toEqual(NINE);
    expect(READY_PRODUCTION_STYLES).toEqual(NINE);
    expect(DEFAULT_STYLE).toBe('cutout-poster');
    expect(READY_PRODUCTION_STYLES[0]).toBe(DEFAULT_STYLE);
  });

  it('names every style in a shape the database accepts, with the Thai', () => {
    for (const style of PRODUCTION_STYLES) {
      expect(style.id).toMatch(/^[a-z][a-z0-9-]{1,39}$/);
      expect(style.label.startsWith(`${style.name} (`)).toBe(true);
      expect(style.label).toMatch(/[฀-๿]+\)$/);
    }
    expect(new Set(PRODUCTION_STYLE_IDS).size).toBe(PRODUCTION_STYLE_IDS.length);
  });
});

describe('style worlds', () => {
  it('draws each style in its own house world of the studio engine', () => {
    expect(STYLE_WORLDS).toEqual({
      'cutout-poster': 'cut',
      'doodle-room': 'doodle',
      'cover-story': 'cover',
      'swatch-deck': 'swatch',
      'photo-pinboard': 'pinboard',
      'grid-reveal': 'grid',
      'type-beat': 'type',
      'chat-bubble': 'chat',
      'film-strip': 'filmstrip',
    });
    expect(new Set(Object.values(STYLE_WORLDS)).size).toBe(NINE.length);
    for (const world of Object.values(STYLE_WORLDS)) expect(world).toMatch(/^[a-z]+$/);
  });

  it('finds the world of a known style and none for an unknown one', () => {
    expect(styleWorld('cutout-poster')).toBe('cut');
    expect(styleWorld('film-strip')).toBe('filmstrip');
    for (const value of ['vintage', '', 'Cutout-Poster', 'constructor', '__proto__']) {
      expect(styleWorld(value)).toBeUndefined();
    }
  });
});

describe('checkStyle', () => {
  it.each(NINE)('accepts the ready style %j', (value) => {
    expect(checkStyle(value)).toEqual({ ok: true, value });
  });

  it.each(['vintage', '', 'Cutout-Poster', 'cut'])('refuses %j', (value) => {
    expect(checkStyle(value)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'style', ready: NINE } },
    });
  });

  it('refuses a style that is planned, not ready', () => {
    expect(checkStyle('doodle-room', ONLY_CUTOUT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'style', ready: ['cutout-poster'] } },
    });
    expect(checkStyle('cutout-poster', ONLY_CUTOUT)).toEqual({ ok: true, value: 'cutout-poster' });
  });
});

describe('styleAgain', () => {
  it('keeps the last style while it is ready, else falls back to the default', () => {
    expect(styleAgain('cutout-poster')).toBe('cutout-poster');
    expect(styleAgain('film-strip')).toBe('film-strip');
    expect(styleAgain(null)).toBe(DEFAULT_STYLE);
    expect(styleAgain(undefined)).toBe(DEFAULT_STYLE);
  });

  it('falls back to the default for a style that stopped being ready', () => {
    expect(styleAgain('doodle-room', ONLY_CUTOUT)).toBe(DEFAULT_STYLE);
    expect(styleAgain('cutout-poster', ONLY_CUTOUT)).toBe('cutout-poster');
  });
});
