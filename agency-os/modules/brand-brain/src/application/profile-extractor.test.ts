import type { TenantId } from '@agency-os/kernel';
import { AppError, err } from '@agency-os/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeRuntime } from '../../test/fake-runtime.js';
import { validProfile } from '../../test/fixtures.js';
import { brandProfileSchema, type BrandProfile } from '../domain/brand-profile.js';
import {
  createProfileExtractor,
  MAX_EXTRACT_CHARS,
  MAX_EXTRACT_DOCUMENTS,
  PROFILE_EXTRACT_INSTRUCTIONS,
  type SourceDocument,
} from './profile-extractor.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
const doc = (text = 'Sound bath for teams. 15,000 บาท'): SourceDocument => ({
  kind: 'service_doc',
  title: 'Services',
  text,
});

describe('createProfileExtractor', () => {
  let runtime: FakeRuntime<BrandProfile>;
  let extractor: ReturnType<typeof createProfileExtractor>;

  beforeEach(() => {
    runtime = new FakeRuntime(validProfile);
    extractor = createProfileExtractor({ runtime });
  });

  it('sends the brand name and documents as untrusted data with the profile schema', async () => {
    await extractor.extract({
      tenantId: TENANT,
      brandName: ' Sonora ',
      documents: [doc(), doc('  '), { kind: 'faq', title: 'FAQ', text: 'Q&A' }],
    });
    expect(runtime.calls).toEqual([
      {
        tenantId: TENANT,
        purpose: 'brand_brain.profile_extract',
        tier: 'reasoning',
        prompt: {
          instructions: PROFILE_EXTRACT_INSTRUCTIONS,
          task: 'Build the brand profile for the brand named in the brand_name document from the brand_document documents.',
          untrusted: [
            { source: 'brand_name', content: 'Sonora' },
            {
              source: 'brand_document',
              content: '[service_doc] Services\n\nSound bath for teams. 15,000 บาท',
            },
            { source: 'brand_document', content: '[faq] FAQ\n\nQ&A' },
          ],
        },
        maxTokens: 8_000,
      },
    ]);
    expect(runtime.schemas[0]).toBe(brandProfileSchema);
  });

  it('returns the drafted profile with call metadata', async () => {
    expect(
      await extractor.extract({ tenantId: TENANT, brandName: 'Sonora', documents: [doc()] }),
    ).toEqual({
      ok: true,
      value: { profile: validProfile, callId: 'call-1', model: 'claude-test', costMicros: 900n },
    });
  });

  it('uses the configured tier', async () => {
    await createProfileExtractor({ runtime, tier: 'standard' }).extract({
      tenantId: TENANT,
      brandName: 'Sonora',
      documents: [doc()],
    });
    expect(runtime.calls[0]?.tier).toBe('standard');
  });

  it('passes runtime failures through', async () => {
    runtime.next = err(new AppError('MODEL_OUTPUT_INVALID', 'bad'));
    const result = await extractor.extract({
      tenantId: TENANT,
      brandName: 'S',
      documents: [doc()],
    });
    expect(result.ok ? undefined : result.error.code).toBe('MODEL_OUTPUT_INVALID');
  });

  it.each([
    ['brandName', { brandName: ' ' }],
    ['brandName', { brandName: 'x'.repeat(201) }],
    ['documents', { documents: [doc(' ')] }],
    ['documents', { documents: Array.from({ length: MAX_EXTRACT_DOCUMENTS + 1 }, () => doc()) }],
    ['documents', { documents: [doc('x'.repeat(MAX_EXTRACT_CHARS + 1))] }],
  ])('rejects an invalid %s without calling the model', async (field, overrides) => {
    const result = await extractor.extract({
      tenantId: TENANT,
      brandName: 'Sonora',
      documents: [doc()],
      ...overrides,
    });
    expect(result.ok ? undefined : result.error.details?.['field']).toBe(field);
    expect(runtime.calls).toHaveLength(0);
  });
});
