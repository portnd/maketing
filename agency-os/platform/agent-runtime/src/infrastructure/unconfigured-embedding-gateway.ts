import { AppError, err } from '@agency-os/kernel';
import type { EmbeddingGateway } from '../application/ports.js';

/**
 * Stands in when no provider key is configured (local development without a Voyage account).
 * Every call fails with CONFIG_INVALID, which the worker treats as permanent, so documents are
 * marked failed with a clear reason instead of waiting forever. Production config requires a key.
 */
export function createUnconfiguredEmbeddingGateway(): EmbeddingGateway {
  return {
    embed: () =>
      Promise.resolve(
        err(
          new AppError('CONFIG_INVALID', 'No embedding provider is configured', {
            details: { dependency: 'voyage' },
          }),
        ),
      ),
  };
}
