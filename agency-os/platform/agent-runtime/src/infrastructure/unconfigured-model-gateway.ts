import { AppError, err } from '@agency-os/kernel';
import type { ModelGateway } from '../application/ports.js';

/**
 * Stands in when no Anthropic key is configured (local development). Every call fails with
 * CONFIG_INVALID, which the worker treats as permanent, so a job fails with a clear reason
 * instead of retrying forever. Production config requires a key.
 */
export function createUnconfiguredModelGateway(): ModelGateway {
  return {
    generate: () =>
      Promise.resolve(
        err(
          new AppError('CONFIG_INVALID', 'No model provider is configured', {
            details: { dependency: 'anthropic' },
          }),
        ),
      ),
  };
}
