import { CONTENT_FORMATS, CONTENT_GOALS } from '../actions/content-inputs';
import type { ExampleBrief } from '../api/growth-client';

/** The API's own cap on a brief's topic (ADR 0043). */
export const MAX_EXAMPLE_TOPIC_CHARS = 500;

const single = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

const oneOf = <T extends string>(values: readonly T[], value: string | undefined): T | undefined =>
  values.find((candidate) => candidate === value);

/**
 * The winning-example lookup on the growth page is a plain GET form: `exampleTopic`, with an
 * optional `exampleFormat` and `exampleGoal`. Returns the brief to send, or undefined when no
 * usable topic was asked for. Unknown choices are dropped rather than sent.
 */
export function exampleBriefFrom(
  query: Readonly<Record<string, string | string[] | undefined>>,
): ExampleBrief | undefined {
  const topic = (single(query['exampleTopic']) ?? '').replace(/\s+/g, ' ').trim();
  if (topic === '' || Array.from(topic).length > MAX_EXAMPLE_TOPIC_CHARS) return undefined;
  const format = oneOf(CONTENT_FORMATS, single(query['exampleFormat']));
  const goal = oneOf(CONTENT_GOALS, single(query['exampleGoal']));
  return {
    topic,
    ...(format !== undefined && { format }),
    ...(goal !== undefined && { goal }),
  };
}
