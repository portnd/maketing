import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import { AppError, err, type Result } from '@agency-os/kernel';
import type {
  BrandFacts,
  BrandRef,
  KeywordMetricsProvider,
  TopicVideoSource,
} from '../application/ports.js';

/**
 * Collectors that cannot run yet fail closed (ADR 0044 §5): they report `not_configured` and every
 * call returns DEPENDENCY_UNAVAILABLE with the reason, without touching the network.
 */
function notConfigured(reason: string, message: string): Result<never, AppError> {
  return err(new AppError('DEPENDENCY_UNAVAILABLE', message, { details: { reason } }));
}

/**
 * Google Ads Keyword Planner: blocked until the agency holds a Basic developer token (ADR 0035 §1
 * row 3; Explorer access excludes `KeywordPlanIdeaService`). Until then the chat records what it
 * saw, cited to evidence, and Search Console supplies the brand's own queries.
 */
export function createUnconfiguredKeywordPlanner(): KeywordMetricsProvider {
  const reason = 'keyword_planner_not_configured';
  return {
    status: { state: 'not_configured', reason },
    metrics: () =>
      Promise.resolve(notConfigured(reason, 'Keyword Planner needs a Basic developer token')),
  };
}

/** YouTube Data API v3: needs the agency's YouTube API key and a per-brand quota budget (C12). */
export function createUnconfiguredYouTubeSource(): TopicVideoSource {
  const reason = 'youtube_not_configured';
  return {
    status: { state: 'not_configured', reason },
    topVideos: () => Promise.resolve(notConfigured(reason, 'YouTube needs an API key (C12)')),
  };
}

/** The part of Brand Brain's service the web module uses. */
export interface BrandBrainReader {
  getBrand(ref: BrandRef): Promise<Result<BrandModelFacts, AppError>>;
}

/**
 * Whether the brand exists and how it sells (ADR 0049); NOT_FOUND is an answer, any other
 * failure propagates.
 */
export function createBrandFacts(brandBrain: BrandBrainReader): BrandFacts {
  async function brandModel(ref: BrandRef): Promise<BrandModelFacts | null> {
    const result = await brandBrain.getBrand(ref);
    if (result.ok) {
      return { businessModel: result.value.businessModel, claimPacks: result.value.claimPacks };
    }
    if (result.error.code === 'NOT_FOUND') return null;
    throw result.error;
  }
  return {
    async brandExists(ref) {
      return (await brandModel(ref)) !== null;
    },
    brandModel,
  };
}
