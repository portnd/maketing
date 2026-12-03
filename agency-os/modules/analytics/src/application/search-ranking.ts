import type { LocalDate } from '../domain/local-date.js';
import type { BrandRef } from './connections-service.js';

/**
 * Where a brand ranks per search query (ADR 0044 §3, the launch keyword universe and baseline):
 * clicks, impressions and the impression-weighted average position over a date range, summed
 * across pages, countries and devices. Queries are lower-cased, as the owned-audience reads do.
 */
export interface QueryRanking {
  readonly query: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly position: number;
}

/** Queries one ranking read returns at most. */
export const MAX_RANKING_ROWS = 5_000;

export interface SearchRankingStore {
  /**
   * Only `queries` (lower-cased) when given, otherwise the most seen; at most `limit` rows
   * (capped at {@link MAX_RANKING_ROWS}), most impressions first.
   */
  queryRankings(
    ref: BrandRef,
    range: { readonly from: LocalDate; readonly to: LocalDate },
    options: { readonly queries?: readonly string[]; readonly limit: number },
  ): Promise<readonly QueryRanking[]>;
}
