import { describe, expect, it } from 'vitest';
import {
  brandProfileSchema,
  DOCUMENT_KINDS,
  MAX_DOCUMENT_CHARS,
  MAX_SOURCE_URI_LENGTH,
  MAX_TITLE_LENGTH,
  normalizeText,
  PROFILE_EXTRACT_INSTRUCTIONS,
  redactPersonalData,
} from './contract.js';
import { brandProfileSchema as domainSchema } from './domain/brand-profile.js';
import * as document from './domain/document.js';
import * as redaction from './domain/redaction.js';
import * as text from './domain/text.js';

describe('Brand Brain contract subpath', () => {
  it('exposes the same profile schema the API enforces', () => {
    expect(brandProfileSchema).toBe(domainSchema);
  });

  it('exposes the document kinds and limits the API enforces', () => {
    expect(DOCUMENT_KINDS).toBe(document.DOCUMENT_KINDS);
    expect([MAX_TITLE_LENGTH, MAX_SOURCE_URI_LENGTH, MAX_DOCUMENT_CHARS]).toEqual([
      document.MAX_TITLE_LENGTH,
      document.MAX_SOURCE_URI_LENGTH,
      document.MAX_DOCUMENT_CHARS,
    ]);
  });

  it('carries the drafting rules, including the health-claim guardrail', () => {
    expect(PROFILE_EXTRACT_INSTRUCTIONS).toContain('Never invent prices');
    expect(PROFILE_EXTRACT_INSTRUCTIONS).toContain('curing or treating illness');
  });

  it('shares the ingestion redaction and normalisation with modules that store customer words', () => {
    expect(redactPersonalData).toBe(redaction.redactPersonalData);
    expect(normalizeText).toBe(text.normalizeText);
    expect(redactPersonalData('โทร 081-234-5678').text).toBe('โทร [redacted-phone]');
  });
});
