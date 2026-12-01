import { prepareDocument } from '@agency-os/brand-brain';
import { describe, expect, it } from 'vitest';
import { MOCK_CAPTIONS, MOCK_CUSTOMER_QUESTIONS, MOCK_DOCUMENTS } from './mock-brand.js';

describe('mock brand data', () => {
  it('contains only documents the ingestion pipeline accepts', () => {
    const rejected = MOCK_DOCUMENTS.filter((document) => !prepareDocument(document).ok);
    expect(rejected.map((document) => document.title)).toEqual([]);
  });

  it('covers each kind of source a real brand provides', () => {
    expect(new Set(MOCK_DOCUMENTS.map((document) => document.kind))).toEqual(
      new Set(['service_doc', 'website', 'faq', 'policy', 'testimonial']),
    );
  });

  it('has non-blank questions and captions within the agents’ limits', () => {
    for (const text of [...MOCK_CUSTOMER_QUESTIONS, ...MOCK_CAPTIONS]) {
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text.length).toBeLessThanOrEqual(1_000);
    }
  });
});
