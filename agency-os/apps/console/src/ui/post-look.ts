import type { FileUse } from '../server/content/stages';

/** How a piece will look in its app (the client's piece page); server and browser alike. */

/** What a post shows around its files. */
export interface PostLook {
  readonly channel: string;
  readonly brandName: string;
  readonly caption: string;
  readonly hashtags: readonly string[];
}

export type PostShape = 'feed' | 'tall';

const APPS = new Set(['instagram', 'facebook', 'tiktok', 'linkedin', 'google_business', 'line']);

/**
 * How a file appears in its app: clips, stories and everything on TikTok fill a tall screen, the
 * rest is a feed card. Undefined where no app shows it (a website), so the files show as they are.
 */
export function postShape(channel: string, use: FileUse | undefined): PostShape | undefined {
  if (!APPS.has(channel)) return undefined;
  return channel === 'tiktok' || use === 'clip' || use === 'story' ? 'tall' : 'feed';
}

/** A caption that a feed cuts short: more than two lines, or long enough to wrap past them. */
export function isLong(text: string): boolean {
  return text.split('\n').length > 2 || text.length > 90;
}

/** A caption with its hashtags, as it is posted. */
export const posted = (body: string, hashtags: readonly string[]): string =>
  hashtags.length === 0 ? body : `${body}\n\n${hashtags.map((tag) => `#${tag}`).join(' ')}`;
