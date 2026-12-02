import { createHash } from 'node:crypto';

/**
 * What of a published item is embedded for retrieving winning examples (ADR 0041 §2, ADR 0043):
 * its title, hook and body, in that order, with personal identifiers redacted first. The text
 * is capped at the embedder's per-text limit, so a long blog post is represented by its opening,
 * which is where the hook and the topic are.
 */
export const MAX_EMBED_SOURCE_CHARS = 4_000;

/** Body characters an example carries back to the chat: enough to learn the shape, not a copy. */
export const EXAMPLE_EXCERPT_CHARS = 1_500;

export interface EmbeddingSource {
  readonly text: string;
  /** sha256 of `text`: the version a stored vector belongs to. */
  readonly sha256: string;
}

/** The first `max` UTF-16 units of `text`, never ending inside a surrogate pair. */
export function truncateUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  const highSurrogate = last >= 0xd800 && last <= 0xdbff;
  return highSurrogate ? cut.slice(0, -1) : cut;
}

/**
 * The text to embed for an item and its hash. `redact` replaces personal identifiers (Brand
 * Brain's rules, injected by the composition root) before anything leaves for the provider.
 */
export function embeddingSource(
  item: { readonly title: string; readonly hook: string | null; readonly body: string },
  redact: (text: string) => string,
): EmbeddingSource {
  const joined = [item.title, item.hook ?? '', item.body]
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join('\n\n');
  const text = truncateUnits(redact(joined).trim(), MAX_EMBED_SOURCE_CHARS);
  return { text, sha256: createHash('sha256').update(text, 'utf8').digest('hex') };
}
