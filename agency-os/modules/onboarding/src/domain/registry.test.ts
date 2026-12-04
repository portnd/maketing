import { describe, expect, it } from 'vitest';
import {
  ENGINE_LABELS,
  ENGINES,
  findRequirement,
  LEVELS,
  MANUAL_REQUIREMENT_KEYS,
  OWNERS,
  REQUIREMENT_KEY_FORMAT,
  REQUIREMENTS,
  requirementsFor,
} from './registry.js';
import { BUSINESS_MODELS, PLAYBOOKS, resolvePlaybook } from './playbooks.js';

describe('data requirement registry', () => {
  it('names every requirement uniquely, in the stored key format, under its own engine', () => {
    const keys = REQUIREMENTS.map((requirement) => requirement.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const requirement of REQUIREMENTS) {
      expect(requirement.key).toMatch(REQUIREMENT_KEY_FORMAT);
      expect(requirement.key.startsWith(`${requirement.engine}.`)).toBe(true);
      expect(LEVELS).toContain(requirement.level);
      expect(OWNERS).toContain(requirement.defaultOwner);
    }
  });

  it('gives every requirement a Thai label and a short way to obtain it', () => {
    const thai = /[฀-๿]/;
    for (const requirement of REQUIREMENTS) {
      expect(requirement.label).toMatch(thai);
      expect(requirement.howToObtain).toMatch(thai);
      expect(requirement.label.length).toBeLessThanOrEqual(80);
      expect(requirement.howToObtain.length).toBeLessThanOrEqual(120);
    }
  });

  it('covers every engine with at least one blocker, and labels every engine in Thai', () => {
    const withoutBlocker = ENGINES.filter(
      (engine) => !REQUIREMENTS.some((r) => r.engine === engine && r.level === 'blocker'),
    );
    expect(withoutBlocker).toEqual([]);
    for (const engine of ENGINES) {
      expect(ENGINE_LABELS[engine]).toMatch(/[฀-๿]/);
    }
  });

  it('derives Brand Brain documents, the approved profile, approved research and connections', () => {
    const auto = REQUIREMENTS.filter((r) => r.source === 'auto').map((r) => [r.key, r.fact]);
    expect(Object.fromEntries(auto)).toEqual({
      'brand_brain.services_pricing': { kind: 'documents', documentKind: 'service_doc' },
      'brand_brain.approved_profile': { kind: 'approved_profile' },
      'brand_brain.website_pages': { kind: 'documents', documentKind: 'website' },
      'brand_brain.faq': { kind: 'documents', documentKind: 'faq' },
      'brand_brain.policies': { kind: 'documents', documentKind: 'policy' },
      'brand_brain.testimonials': { kind: 'documents', documentKind: 'testimonial' },
      'research.dossier_approved': { kind: 'research_approved' },
      'reporting.search_console': { kind: 'connection', provider: 'search_console' },
      'reporting.ga4': { kind: 'connection', provider: 'ga4' },
      'reporting.meta_ads': { kind: 'connection', provider: 'meta_ads' },
      'local_search.google_business_profile_manager': { kind: 'gbp_manager_access' },
      'local_search.location_verified': { kind: 'gbp_location_verified' },
    });
  });

  it('leaves access, budgets, tracking, booking data and compliance to people', () => {
    expect(MANUAL_REQUIREMENT_KEYS).toEqual([
      'content.publishing_access',
      'pipeline.lead_handler',
      'web.domain_access',
      'media.business_manager_partner',
      'media.ad_payment_method',
      'media.approved_budget',
      'media.meta_pixel_capi',
      'conversation.line_oa_messaging_api',
      'booking.services',
      'booking.providers',
      'booking.availability',
      'booking.service_area',
      'compliance.privacy_notice',
      'compliance.consent_banner',
      'compliance.prohibited_claims',
    ]);
  });

  it('finds a requirement by key and nothing for an unknown one', () => {
    expect(findRequirement('media.approved_budget')).toMatchObject({
      engine: 'media',
      level: 'blocker',
      source: 'manual',
    });
    expect(findRequirement('media.unknown')).toBeUndefined();
  });

  it.each([
    ['brand_brain.faq', true],
    ['local_search.google_business_profile_manager', true],
    ['Media.budget', false],
    ['media', false],
    ['media.', false],
    ['.budget', false],
    ['media.budget;drop', false],
    [`media.${'x'.repeat(61)}`, true],
    [`media.${'x'.repeat(62)}`, false],
  ])('key format accepts %s: %s', (key, valid) => {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored pattern without nested quantifiers: linear time
    expect(REQUIREMENT_KEY_FORMAT.test(key)).toBe(valid);
  });

  it('only names known business models in appliesTo, each once', () => {
    for (const requirement of REQUIREMENTS) {
      if (requirement.appliesTo === undefined) continue;
      expect(requirement.appliesTo.length).toBeGreaterThan(0);
      expect(new Set(requirement.appliesTo).size).toBe(requirement.appliesTo.length);
      for (const model of requirement.appliesTo) expect(BUSINESS_MODELS).toContain(model);
    }
  });

  it('keeps every requirement for a brand without a business model (the legacy playbook)', () => {
    const legacy = resolvePlaybook({ businessModel: null, claimPacks: [] });
    expect(requirementsFor(legacy)).toEqual(REQUIREMENTS);
  });

  it('asks booking data only of booking businesses and the lead handler only where leads are worked', () => {
    const keysFor = (model: (typeof BUSINESS_MODELS)[number]) =>
      requirementsFor(PLAYBOOKS[model]).map((r) => r.key);
    expect(keysFor('service_booking')).toContain('booking.services');
    expect(keysFor('quote_project')).not.toContain('booking.services');
    expect(keysFor('quote_project')).toContain('pipeline.lead_handler');
    expect(keysFor('local_retail')).not.toContain('pipeline.lead_handler');
    expect(keysFor('ecommerce')).not.toContain('local_search.google_business_profile_manager');
    expect(keysFor('b2b_sales')).not.toContain('conversation.line_oa_messaging_api');
  });

  it('keeps registry order and filters a given registry by engine order and model', () => {
    const custom = REQUIREMENTS.filter((r) => r.engine === 'booking' || r.engine === 'web');
    expect(
      requirementsFor({ model: 'service_booking', engineOrder: ['web', 'booking'] }, custom),
    ).toEqual(custom);
    expect(
      requirementsFor({ model: 'quote_project', engineOrder: ['web', 'booking'] }, custom).map(
        (r) => r.key,
      ),
    ).toEqual(['web.domain_access']);
    expect(requirementsFor({ model: 'service_booking', engineOrder: ['booking'] }, custom)).toEqual(
      custom.filter((r) => r.engine === 'booking'),
    );
  });
});
