import { describe, expect, it } from 'vitest';
import { validProfile } from '../../test/fixtures.js';
import {
  toDocument,
  toProfile,
  toVectorLiteral,
  type DocumentRow,
  type ProfileRow,
} from './kysely-brand-brain.js';

const at = new Date('2026-12-01T03:00:00.000Z');

const documentRow = (overrides: Partial<DocumentRow> = {}): DocumentRow => ({
  id: 'd',
  tenant_id: 't',
  brand_id: 'b',
  kind: 'faq',
  title: 'FAQ',
  source_uri: null,
  content_sha256: 'a'.repeat(64),
  char_count: '42',
  chunk_count: '2',
  status: 'pending',
  embedding_model: null,
  embedded_at: null,
  failure_reason: null,
  created_at: at,
  ...overrides,
});

const profileRow = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  id: 'p',
  tenant_id: 't',
  brand_id: 'b',
  version: '3',
  status: 'draft',
  profile: validProfile,
  created_by_type: 'agent',
  created_by_id: 'brand_brain.profile_extract',
  approved_by: null,
  approved_at: null,
  created_at: at,
  ...overrides,
});

describe('toDocument', () => {
  it('maps a pending row and omits absent optional fields', () => {
    expect(toDocument(documentRow())).toEqual({
      id: 'd',
      tenantId: 't',
      brandId: 'b',
      kind: 'faq',
      title: 'FAQ',
      contentSha256: 'a'.repeat(64),
      charCount: 42,
      chunkCount: 2,
      status: 'pending',
      createdAt: at,
    });
  });

  it('maps every optional field when present', () => {
    expect(
      toDocument(
        documentRow({
          source_uri: 'https://example.com',
          status: 'embedded',
          embedding_model: 'voyage-4',
          embedded_at: at,
          failure_reason: 'n/a',
        }),
      ),
    ).toMatchObject({
      sourceUri: 'https://example.com',
      status: 'embedded',
      embeddingModel: 'voyage-4',
      embeddedAt: at,
      failureReason: 'n/a',
    });
  });

  it.each([
    [{ kind: 'brochure' }, /document kind/],
    [{ status: 'archived' }, /document status/],
  ])('refuses an unexpected value %j from the database', (overrides, message) => {
    expect(() => toDocument(documentRow(overrides))).toThrow(message);
  });
});

describe('toProfile', () => {
  it('maps a draft without an approval', () => {
    const profile = toProfile(profileRow());
    expect(profile).toEqual({
      id: 'p',
      tenantId: 't',
      brandId: 'b',
      version: 3,
      status: 'draft',
      profile: validProfile,
      createdBy: { type: 'agent', id: 'brand_brain.profile_extract' },
      createdAt: at,
    });
  });

  it('maps the approval of an approved version', () => {
    expect(
      toProfile(profileRow({ status: 'approved', approved_by: 'u', approved_at: at })).approval,
    ).toEqual({ by: 'u', at });
  });

  it('refuses a stored profile that no longer matches the schema', () => {
    expect(() => toProfile(profileRow({ profile: { identity: {} } }))).toThrow(/no longer matches/);
  });

  it.each([
    [{ status: 'archived' }, /profile status/],
    [{ created_by_type: 'robot' }, /profile author type/],
  ])('refuses an unexpected value %j from the database', (overrides, message) => {
    expect(() => toProfile(profileRow(overrides))).toThrow(message);
  });
});

describe('toVectorLiteral', () => {
  it('formats a vector in pgvector text form', () => {
    expect(toVectorLiteral([0.5, -1, 1e-7])).toBe('[0.5,-1,1e-7]');
  });
});
