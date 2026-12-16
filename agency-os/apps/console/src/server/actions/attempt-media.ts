import { ApiProblem } from '../api/problem';
import { mediaProblemMessage } from '../content/media-messages';
import { attempt, type FormState } from './form-state';

/** `attempt`, with the media library's own words for its refusals. */
export async function attemptMedia(
  call: () => Promise<void>,
  successMessage: string,
): Promise<FormState> {
  let refusal: string | undefined;
  const state = await attempt(async () => {
    try {
      await call();
    } catch (error) {
      if (error instanceof ApiProblem) refusal = mediaProblemMessage(error);
      throw error;
    }
  }, successMessage);
  return refusal === undefined ? state : { status: 'error', message: refusal };
}
