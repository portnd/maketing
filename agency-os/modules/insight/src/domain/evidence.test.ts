import fc from 'fast-check';
import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId, EvidenceId } from './common.js';
import {
  EVIDENCE_METHODS,
  EVIDENCE_SOURCE_TYPES,
  MAX_EXCERPT_CHARS,
  prepareEvidence,
  residualPersonalMarker,
  SOURCE_METHODS,
  type EvidenceInput,
} from './evidence.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-000000000001' as EvidenceId,
  tenantId: '01938f3e-0000-7000-8000-0000000000aa' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000bb' as BrandId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:u1' },
  today: '2026-12-03',
  now: NOW,
};

const pantip = (overrides: Partial<EvidenceInput> = {}): EvidenceInput => ({
  sourceType: 'pantip',
  method: 'chat_web',
  sourceUrl: 'https://pantip.com/topic/42424242',
  excerpt: 'ผู้ตั้งกระทู้ถามว่าซาวด์บาธที่บ้านราคาเท่าไหร่ และกังวลเรื่องความปลอดภัย',
  observedOn: '2026-12-01',
  ...overrides,
});

describe('prepareEvidence', () => {
  it('keeps a cited public observation, cleaned', () => {
    const result = prepareEvidence(
      pantip({ excerpt: '  ราคา\n\nคือคำถามแรก ', metric: { label: ' replies ', value: 48 } }),
      CONTEXT,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        id: CONTEXT.id,
        tenantId: CONTEXT.tenantId,
        brandId: CONTEXT.brandId,
        recordedBy: CONTEXT.recordedBy,
        sourceType: 'pantip',
        method: 'chat_web',
        sourceUrl: 'https://pantip.com/topic/42424242',
        dataset: null,
        excerpt: 'ราคา คือคำถามแรก',
        redactedItems: 0,
        metric: { label: 'replies', value: 48 },
        observedOn: '2026-12-01',
        createdAt: NOW,
      },
    });
  });

  it('keeps first-party evidence that names its dataset instead of a page', () => {
    const result = prepareEvidence(
      {
        sourceType: 'search_console',
        method: 'first_party',
        dataset: 'Search Console 90 days to 2026-12-02',
        excerpt: 'คำค้นที่มีคำว่าราคาได้ impressions มากที่สุด',
        metric: { label: 'impressions (price intent)', value: 1240 },
        observedOn: '2026-12-02',
      },
      CONTEXT,
    );
    expect(result).toMatchObject({
      ok: true,
      value: { sourceUrl: null, dataset: 'Search Console 90 days to 2026-12-02' },
    });
  });

  it('refuses sources off the approved list and methods a source does not allow', () => {
    expect(prepareEvidence(pantip({ sourceType: 'linkedin_scrape' }), CONTEXT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'sourceType' } },
    });
    expect(prepareEvidence(pantip({ method: 'crawler' }), CONTEXT)).toMatchObject({
      ok: false,
      error: { details: { field: 'method' } },
    });
    expect(prepareEvidence(pantip({ method: 'api' }), CONTEXT)).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: { reason: 'method_not_allowed_for_source', allowed: ['chat_web'] },
      },
    });
  });

  it('allows exactly the methods of each source', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...EVIDENCE_SOURCE_TYPES),
        fc.constantFrom(...EVIDENCE_METHODS),
        (sourceType, method) => {
          const result = prepareEvidence(pantip({ sourceType, method, dataset: 'Our dataset' }), {
            ...CONTEXT,
            viaPlannerExport: true,
          });
          expect(result.ok).toBe(SOURCE_METHODS[sourceType].includes(method));
        },
      ),
    );
  });

  it('records manual Keyword Planner evidence only when a person approves an export', () => {
    const planner = pantip({
      sourceType: 'keyword_planner',
      method: 'manual',
      sourceUrl: undefined,
      dataset: 'Keyword Planner export "seed", 2025-12-01–2026-11-30',
    });
    expect(prepareEvidence(planner, CONTEXT)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'planner_export_required' } },
    });
    expect(prepareEvidence(planner, { ...CONTEXT, viaPlannerExport: false })).toMatchObject({
      ok: false,
    });
    expect(prepareEvidence(planner, { ...CONTEXT, viaPlannerExport: true })).toMatchObject({
      ok: true,
      value: { sourceType: 'keyword_planner', method: 'manual', sourceUrl: null },
    });
    // The collector's own method needs no export.
    expect(
      prepareEvidence(
        { ...planner, method: 'api', sourceUrl: 'https://ads.google.com/aw/keywordplanner' },
        CONTEXT,
      ),
    ).toMatchObject({ ok: true });
  });

  it('needs a page for public sources and a dataset for first-party ones', () => {
    expect(prepareEvidence(pantip({ sourceUrl: undefined }), CONTEXT)).toMatchObject({
      ok: false,
      error: { details: { field: 'sourceUrl' } },
    });
    expect(
      prepareEvidence(pantip({ sourceUrl: 'http://pantip.com/topic/1' }), CONTEXT),
    ).toMatchObject({ ok: false, error: { details: { field: 'sourceUrl' } } });
    expect(
      prepareEvidence(
        {
          ...pantip(),
          sourceType: 'ga4',
          method: 'first_party',
          sourceUrl: undefined,
          dataset: ' ',
        },
        CONTEXT,
      ),
    ).toMatchObject({ ok: false, error: { details: { field: 'dataset' } } });
    expect(
      prepareEvidence(
        { ...pantip(), sourceType: 'ga4', method: 'first_party', dataset: 'x'.repeat(201) },
        CONTEXT,
      ),
    ).toMatchObject({ ok: false, error: { details: { field: 'dataset' } } });
  });

  it('redacts identifiers in the excerpt and counts them', () => {
    const result = prepareEvidence(pantip({ excerpt: 'ติดต่อ 081-234-5678 เพื่อจอง' }), CONTEXT);
    expect(result).toMatchObject({
      ok: true,
      value: { excerpt: 'ติดต่อ [redacted-phone] เพื่อจอง', redactedItems: 1 },
    });
  });

  it('refuses excerpts and sources that still point at a person', () => {
    expect(prepareEvidence(pantip({ excerpt: 'รีวิวจาก @somchai.p ว่าดี' }), CONTEXT)).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: { reason: 'personal_data_in_evidence', marker: 'social_handle' },
      },
    });
    expect(prepareEvidence(pantip({ excerpt: 'ดูที่ instagram.com/someone' }), CONTEXT)).toMatchObject(
      { ok: false, error: { details: { marker: 'profile_link' } } },
    );
    expect(
      prepareEvidence(pantip({ sourceUrl: 'https://pantip.com/profile/123456' }), CONTEXT),
    ).toMatchObject({
      ok: false,
      error: { details: { field: 'sourceUrl', marker: 'profile_link' } },
    });
  });

  it('caps the excerpt at 500 characters in our own words', () => {
    expect(prepareEvidence(pantip({ excerpt: 'ก'.repeat(MAX_EXCERPT_CHARS) }), CONTEXT).ok).toBe(
      true,
    );
    expect(
      prepareEvidence(pantip({ excerpt: 'ก'.repeat(MAX_EXCERPT_CHARS + 1) }), CONTEXT),
    ).toMatchObject({ ok: false, error: { details: { field: 'excerpt' } } });
    expect(prepareEvidence(pantip({ excerpt: ' ​ ' }), CONTEXT)).toMatchObject({
      ok: false,
      error: { details: { field: 'excerpt' } },
    });
    // A placeholder longer than the number it replaces is cut back to the cap.
    const long = prepareEvidence(
      pantip({ excerpt: `${'ก'.repeat(MAX_EXCERPT_CHARS - 12)} 0812345678` }),
      CONTEXT,
    );
    expect(long.ok && Array.from(long.value.excerpt).length).toBe(MAX_EXCERPT_CHARS);
  });

  it('checks the metric label and value', () => {
    expect(prepareEvidence(pantip({ metric: { label: '', value: 1 } }), CONTEXT)).toMatchObject({
      ok: false,
      error: { details: { field: 'metric.label' } },
    });
    expect(
      prepareEvidence(pantip({ metric: { label: 'x'.repeat(101), value: 1 } }), CONTEXT),
    ).toMatchObject({ ok: false, error: { details: { field: 'metric.label' } } });
    expect(
      prepareEvidence(pantip({ metric: { label: 'views', value: Number.NaN } }), CONTEXT),
    ).toMatchObject({ ok: false, error: { details: { field: 'metric.value' } } });
    expect(
      prepareEvidence(pantip({ metric: { label: 'views', value: 2e15 } }), CONTEXT),
    ).toMatchObject({ ok: false, error: { details: { field: 'metric.value' } } });
  });

  it('takes observations from the last 365 days, never the future', () => {
    expect(prepareEvidence(pantip({ observedOn: '2025-12-03' }), CONTEXT).ok).toBe(true);
    for (const observedOn of ['2025-12-02', '2026-12-04', '2026-13-01']) {
      expect(prepareEvidence(pantip({ observedOn }), CONTEXT)).toMatchObject({
        ok: false,
        error: { details: { field: 'observedOn' } },
      });
    }
  });
});

describe('residualPersonalMarker', () => {
  it('spots handles and profile links but not prices or emails already redacted', () => {
    expect(residualPersonalMarker('ถาม @brand_th')).toBe('social_handle');
    expect(residualPersonalMarker('see TikTok.com/@creator')).toBe('social_handle');
    expect(residualPersonalMarker('line.me/ti/p/abc')).toBe('profile_link');
    expect(residualPersonalMarker('ราคา@500 บาท')).toBeUndefined();
    expect(residualPersonalMarker('[redacted-email] ถามเรื่องราคา')).toBeUndefined();
  });
});
