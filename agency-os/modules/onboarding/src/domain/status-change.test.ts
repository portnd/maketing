import { describe, expect, it } from 'vitest';
import { MAX_EVIDENCE_URL_LENGTH, MAX_NOTE_CHARS, validateStatusChange } from './status-change.js';

const KEY = 'media.approved_budget';

describe('validateStatusChange', () => {
  it('accepts a manual requirement, trims text and falls back to the default owner', () => {
    expect(
      validateStatusChange({
        key: KEY,
        status: 'provided',
        note: '  งบ 30,000 บาท/เดือน  ',
        evidenceUrl: '  https://drive.example.com/budget.pdf  ',
      }),
    ).toEqual({
      ok: true,
      value: {
        key: KEY,
        status: 'provided',
        owner: 'client',
        note: 'งบ 30,000 บาท/เดือน',
        evidenceUrl: 'https://drive.example.com/budget.pdf',
      },
    });
  });

  it('keeps an explicit owner and turns blank text into none', () => {
    expect(
      validateStatusChange({
        key: KEY,
        status: 'requested',
        owner: 'agency',
        note: '   ',
        evidenceUrl: '',
      }),
    ).toEqual({
      ok: true,
      value: { key: KEY, status: 'requested', owner: 'agency', note: null, evidenceUrl: null },
    });
  });

  it('stores the link in its canonical form', () => {
    const result = validateStatusChange({
      key: KEY,
      status: 'provided',
      evidenceUrl: 'HTTPS://Drive.Example.com/a b'.replace(' ', '%20'),
    });
    expect(result).toMatchObject({
      ok: true,
      value: { evidenceUrl: 'https://drive.example.com/a%20b' },
    });
  });

  it('refuses a key the registry does not know as not found', () => {
    expect(validateStatusChange({ key: 'media.unknown', status: 'provided' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', details: { field: 'key' } },
    });
  });

  it('refuses an automatic requirement: it is derived, never set by hand', () => {
    expect(
      validateStatusChange({ key: 'reporting.ga4', status: 'verified', note: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'key' } },
    });
  });

  it.each([
    [{ status: 'done' }, 'status'],
    [{ status: 'provided', owner: 'someone' }, 'owner'],
    [{ status: 'provided', note: 'ก'.repeat(MAX_NOTE_CHARS + 1) }, 'note'],
    [{ status: 'provided', evidenceUrl: 'http://example.com/x' }, 'evidenceUrl'],
    [{ status: 'provided', evidenceUrl: 'javascript:alert(1)' }, 'evidenceUrl'],
    [{ status: 'provided', evidenceUrl: 'not a url' }, 'evidenceUrl'],
    [{ status: 'provided', evidenceUrl: 'https://exa mple.com' }, 'evidenceUrl'],
    [
      {
        status: 'provided',
        evidenceUrl: `https://example.com/${'a'.repeat(MAX_EVIDENCE_URL_LENGTH)}`,
      },
      'evidenceUrl',
    ],
    [{ status: 'verified' }, 'evidenceUrl'],
    [{ status: 'verified', note: '  ', evidenceUrl: ' ' }, 'evidenceUrl'],
  ])('refuses %o at %s', (input, field) => {
    expect(validateStatusChange({ key: KEY, ...input })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('counts characters as the database does (an emoji is one)', () => {
    const note = '🙂'.repeat(MAX_NOTE_CHARS);
    expect(validateStatusChange({ key: KEY, status: 'provided', note })).toMatchObject({
      ok: true,
    });
  });

  it.each([
    [{ note: 'เห็นสิทธิ์ใน Business Settings แล้ว' }],
    [{ evidenceUrl: 'https://business.facebook.com/settings/partners' }],
  ])('accepts verified with a note or a link: %o', (evidence) => {
    expect(validateStatusChange({ key: KEY, status: 'verified', ...evidence })).toMatchObject({
      ok: true,
      value: { status: 'verified' },
    });
  });
});
