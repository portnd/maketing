import { AppError, err, ok } from '@agency-os/kernel';
import type { MediaFetcher } from '../application/media-ports.js';

/**
 * Downloads an export over https. The caller has already checked the host against the allow-list;
 * a redirect is refused, because it could point anywhere. Size is capped where the body is read.
 */
export function createMediaFetcher(
  options: { readonly fetch?: typeof fetch; readonly timeoutMs?: number } = {},
): MediaFetcher {
  const send = options.fetch ?? fetch;
  return {
    async fetch(url) {
      let response: Response;
      try {
        response = await send(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
        });
      } catch (cause) {
        return err(
          new AppError('DEPENDENCY_UNAVAILABLE', 'The export could not be downloaded', { cause }),
        );
      }
      if (!response.ok || response.body === null) {
        await response.body?.cancel();
        return response.status >= 500
          ? err(new AppError('DEPENDENCY_UNAVAILABLE', 'Canva failed to send the export'))
          : err(
              new AppError('VALIDATION_FAILED', 'The export link has expired: export it again', {
                details: { field: 'url' },
              }),
            );
      }
      return ok(response.body);
    },
  };
}
