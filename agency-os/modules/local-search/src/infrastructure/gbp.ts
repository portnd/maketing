import { AppError, err } from '@agency-os/kernel';
import type { GbpConnector } from '../application/ports.js';

/**
 * Google Business Profile API: refused until the agency has API access and a token (ACTION_PLAN
 * C5), like the Keyword Planner collector (ADR 0044 §5). It reports `not_configured` and every
 * call fails closed with DEPENDENCY_UNAVAILABLE and the reason, without touching the network.
 * Until then listings, ratings and reviews are recorded by hand or imported from a CSV export.
 */
export function createUnconfiguredGbpConnector(): GbpConnector {
  const reason = 'gbp_not_configured';
  return {
    status: { state: 'not_configured', reason },
    sync: () =>
      Promise.resolve(
        err(
          new AppError(
            'DEPENDENCY_UNAVAILABLE',
            'Google Business Profile API access is pending (C5); record listings by hand or import a CSV export',
            { details: { reason } },
          ),
        ),
      ),
  };
}
