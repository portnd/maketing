import type { TenantId, UserId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { validProfile } from '../../test/fixtures.js';
import type { BrandId } from './document.js';
import {
  approveProfileVersion,
  parseBrandProfile,
  supersedeProfileVersion,
  type BrandProfileId,
  type BrandProfileVersion,
} from './brand-profile.js';

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- fixture UUID, not a credential
const USER = '00000000-0000-7000-8000-0000000000aa' as UserId;
const at = new Date('2026-12-01T03:00:00.000Z');

const draft = (overrides: Partial<BrandProfileVersion> = {}): BrandProfileVersion => ({
  id: '00000000-0000-7000-8000-000000000001' as BrandProfileId,
  tenantId: '00000000-0000-7000-8000-000000000002' as TenantId,
  brandId: '00000000-0000-7000-8000-000000000003' as BrandId,
  version: 1,
  status: 'draft',
  profile: validProfile,
  createdBy: { type: 'agent', id: 'brand_brain.profile_extract' },
  createdAt: at,
  ...overrides,
});

const issuesOf = (input: unknown) => {
  const result = parseBrandProfile(input);
  return result.ok ? [] : (result.error.details?.['issues'] as { path: string }[]);
};

describe('parseBrandProfile', () => {
  it('accepts a complete profile and trims text', () => {
    const result = parseBrandProfile({
      ...validProfile,
      identity: { ...validProfile.identity, name: '  Sound Studio  ' },
    });
    expect(result).toEqual({ ok: true, value: validProfile });
  });

  it('accepts a profile with no offers, audiences or areas yet', () => {
    expect(
      parseBrandProfile({ ...validProfile, offers: [], audiences: [], serviceAreas: [] }).ok,
    ).toBe(true);
  });

  it.each([
    ['an unknown top-level field', { ...validProfile, secret: 'x' }, ''],
    [
      'an empty name',
      { ...validProfile, identity: { ...validProfile.identity, name: ' ' } },
      'identity.name',
    ],
    [
      'no voice traits',
      { ...validProfile, voice: { ...validProfile.voice, traits: [] } },
      'voice.traits',
    ],
    [
      'an unknown formality',
      { ...validProfile, voice: { ...validProfile.voice, formality: 'slang' } },
      'voice.formality',
    ],
    [
      'an unsupported language',
      { ...validProfile, voice: { ...validProfile.voice, languages: ['jp'] } },
      'voice.languages.0',
    ],
    [
      'a fractional price',
      {
        ...validProfile,
        offers: [
          { ...validProfile.offers[0], price: { amountMinor: 1.5, currency: 'THB', unit: 'x' } },
        ],
      },
      'offers.0.price.amountMinor',
    ],
    [
      'a lower-case currency',
      {
        ...validProfile,
        offers: [
          { ...validProfile.offers[0], price: { amountMinor: 1, currency: 'thb', unit: 'x' } },
        ],
      },
      'offers.0.price.currency',
    ],
    ['a missing guardrails section', { ...validProfile, guardrails: undefined }, 'guardrails'],
  ])('rejects %s and names the path', (_label, input, path) => {
    expect(issuesOf(input).map((issue) => issue.path)).toContain(path);
  });

  it('never echoes submitted values in the error', () => {
    const result = parseBrandProfile({
      ...validProfile,
      identity: { ...validProfile.identity, name: 'x'.repeat(201), story: 'secret client data' },
    });
    expect(JSON.stringify(result.ok ? undefined : result.error.details)).not.toContain('secret');
  });

  it('reports at most 20 issues', () => {
    // 30 empty offers produce well over 20 issues (several required fields each).
    expect(issuesOf({ offers: Array.from({ length: 30 }, () => ({})) })).toHaveLength(20);
  });

  it('explains a validation failure with a stable code and field', () => {
    const result = parseBrandProfile({});
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Invalid brand profile',
      details: { field: 'profile' },
    });
  });

  it.each(['casual', 'friendly', 'professional', 'formal'] as const)(
    'accepts the %s formality',
    (formality) => {
      const voice = { ...validProfile.voice, formality };
      expect(parseBrandProfile({ ...validProfile, voice }).ok).toBe(true);
    },
  );

  it.each(['b2b', 'b2c', 'both'] as const)('accepts offers for %s', (audience) => {
    const offers = [{ ...validProfile.offers[1], audience }];
    expect(parseBrandProfile({ ...validProfile, offers }).ok).toBe(true);
  });

  it('accepts one or both languages but not none or more than two', () => {
    const withLanguages = (languages: string[]) => ({
      ...validProfile,
      voice: { ...validProfile.voice, languages },
    });
    expect(parseBrandProfile(withLanguages(['th'])).ok).toBe(true);
    expect(parseBrandProfile(withLanguages([])).ok).toBe(false);
    expect(parseBrandProfile(withLanguages(['th', 'en', 'th'])).ok).toBe(false);
  });

  it.each(['THBX', 'XTHB', 'TH'])('rejects the currency %j', (currency) => {
    const offers = [{ ...validProfile.offers[0], price: { amountMinor: 1, currency, unit: 'x' } }];
    expect(parseBrandProfile({ ...validProfile, offers }).ok).toBe(false);
  });
});

describe('approveProfileVersion', () => {
  it('approves a draft and records who and when', () => {
    expect(approveProfileVersion(draft(), USER, at)).toEqual({
      ok: true,
      value: { ...draft(), status: 'approved', approval: { by: USER, at } },
    });
  });

  it.each(['approved', 'superseded'] as const)('refuses to approve a %s version', (status) => {
    const result = approveProfileVersion(draft({ status, approval: { by: USER, at } }), USER, at);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'CONFLICT',
      message: 'Only a draft brand profile can be approved',
      details: { status },
    });
  });
});

describe('supersedeProfileVersion', () => {
  it('marks the approved version superseded and keeps its approval', () => {
    const approved = draft({ status: 'approved', approval: { by: USER, at } });
    expect(supersedeProfileVersion(approved)).toEqual({ ...approved, status: 'superseded' });
  });

  it('throws for anything but the approved version (a bug, not a user error)', () => {
    expect(() => supersedeProfileVersion(draft())).toThrow(/Only the approved/);
  });
});
