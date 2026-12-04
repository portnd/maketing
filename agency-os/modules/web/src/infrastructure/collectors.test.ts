import { AppError, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/common.js';
import {
  createBrandFacts,
  createUnconfiguredKeywordPlanner,
  createUnconfiguredYouTubeSource,
} from './collectors.js';

const REF = { tenantId: 't-1' as TenantId, brandId: 'b-1' as BrandId };

describe('fail-closed collectors', () => {
  it('reports Keyword Planner as not configured and refuses every call', async () => {
    const planner = createUnconfiguredKeywordPlanner();
    expect(planner.status).toEqual({
      state: 'not_configured',
      reason: 'keyword_planner_not_configured',
    });
    expect(await planner.metrics({ queries: ['ซาวด์บาธ'], language: 'th' })).toMatchObject({
      ok: false,
      error: {
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { reason: 'keyword_planner_not_configured' },
      },
    });
  });

  it('reports YouTube as not configured and refuses every call', async () => {
    const youtube = createUnconfiguredYouTubeSource();
    expect(youtube.status).toEqual({ state: 'not_configured', reason: 'youtube_not_configured' });
    expect(
      await youtube.topVideos({ query: 'sound bath', regionCode: 'TH', limit: 10 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'youtube_not_configured' } },
    });
  });
});

describe('createBrandFacts', () => {
  it('answers from Brand Brain and propagates failures other than NOT_FOUND', async () => {
    const facts = (
      result: Awaited<ReturnType<Parameters<typeof createBrandFacts>[0]['getBrand']>>,
    ) => createBrandFacts({ getBrand: () => Promise.resolve(result) });
    const solar = {
      businessModel: 'quote_project' as const,
      claimPacks: ['financial_return' as const],
    };
    expect(await facts({ ok: true, value: solar }).brandExists(REF)).toBe(true);
    expect(
      await facts({ ok: true, value: { ...solar, name: 'x' } as typeof solar }).brandModel(REF),
    ).toEqual(solar);
    const missing = facts({ ok: false, error: new AppError('NOT_FOUND', 'x') });
    expect(await missing.brandExists(REF)).toBe(false);
    expect(await missing.brandModel(REF)).toBeNull();
    await expect(
      facts({ ok: false, error: new AppError('INTERNAL', 'x') }).brandExists(REF),
    ).rejects.toThrow('x');
  });
});
