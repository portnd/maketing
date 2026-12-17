import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The media library API (ADR 0053) as the console uses it. Bytes stream through, both ways. */

const C = '/v1/tenants/{tenantId}/brands/{brandId}/content' as const;

type ItemMedia =
  paths[`${typeof C}/items/{itemId}/media`]['get']['responses'][200]['content']['application/json'];
export type ContentMediaFile = ItemMedia['items'][number];
type Review =
  paths[`${typeof C}/items/{itemId}/media-review`]['get']['responses'][200]['content']['application/json'];
export type MediaReviewState = Review;
/** A person's own look: no scores, a decision. */
export interface PersonReview {
  readonly sound: 'none' | 'good' | 'bad' | 'not_heard';
  readonly fixes: readonly string[];
}
export type MediaOrigin = ContentMediaFile['origin'];

/** The library files the page offers to reuse. */
const LIBRARY_SIZE = 24;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface ContentMediaClient {
  readonly itemMedia: (
    tenantId: string,
    brandId: string,
    itemId: string,
  ) => Promise<readonly ContentMediaFile[]>;
  readonly library: (tenantId: string, brandId: string) => Promise<readonly ContentMediaFile[]>;
  readonly setItemMedia: (
    tenantId: string,
    brandId: string,
    itemId: string,
    assetIds: readonly string[],
  ) => Promise<readonly ContentMediaFile[]>;
  readonly review: (tenantId: string, brandId: string, itemId: string) => Promise<MediaReviewState>;
  readonly recordReview: (
    tenantId: string,
    brandId: string,
    itemId: string,
    review: PersonReview,
  ) => Promise<MediaReviewState>;
  /** Streams a file to the library; the API reads its type and size from the bytes. */
  readonly upload: (
    tenantId: string,
    brandId: string,
    origin: MediaOrigin,
    body: ReadableStream<Uint8Array>,
  ) => Promise<ContentMediaFile>;
  /** The bytes of a file as the API answers them: whole, one range, or 416. */
  readonly open: (
    tenantId: string,
    brandId: string,
    assetId: string,
    range: string | undefined,
  ) => Promise<Response>;
  /** Every approved file of an item and its caption, as one ZIP (ADR 0055). */
  readonly archive: (tenantId: string, brandId: string, itemId: string) => Promise<Response>;
}

export function createContentMediaClient(
  client: Client<paths>,
  raw: {
    readonly baseUrl: string;
    readonly accessToken: string;
    readonly fetch?: ((request: Request) => Promise<Response>) | undefined;
  },
): ContentMediaClient {
  const item = (tenantId: string, brandId: string, itemId: string) => ({
    path: { tenantId, brandId, itemId },
  });
  const send = raw.fetch ?? fetch;
  /** The calls that carry bytes, which the generated JSON client does not describe. */
  const bytes = (
    tenantId: string,
    brandId: string,
    path: string,
    {
      headers,
      ...init
    }: Omit<RequestInit, 'headers'> & {
      readonly headers?: Readonly<Record<string, string>>;
      readonly duplex?: 'half';
    },
  ) => {
    const brand = `/v1/tenants/${encodeURIComponent(tenantId)}/brands/${encodeURIComponent(brandId)}`;
    return send(
      new Request(`${raw.baseUrl}${brand}/content/${path}`, {
        ...init,
        headers: { ...headers, Authorization: `Bearer ${raw.accessToken}` },
        cache: 'no-store',
      }),
    );
  };

  return {
    async itemMedia(tenantId, brandId, itemId) {
      const params = item(tenantId, brandId, itemId);
      return unwrap(await client.GET(`${C}/items/{itemId}/media`, { params })).items;
    },
    async library(tenantId, brandId) {
      const params = { path: { tenantId, brandId }, query: { limit: LIBRARY_SIZE } };
      return unwrap(await client.GET(`${C}/media`, { params })).items;
    },
    async setItemMedia(tenantId, brandId, itemId, assetIds) {
      const params = item(tenantId, brandId, itemId);
      const body = { assetIds: [...assetIds] };
      return unwrap(await client.PUT(`${C}/items/{itemId}/media`, { params, body })).items;
    },
    async review(tenantId, brandId, itemId) {
      const params = item(tenantId, brandId, itemId);
      return unwrap(await client.GET(`${C}/items/{itemId}/media-review`, { params }));
    },
    async recordReview(tenantId, brandId, itemId, { sound, fixes }) {
      const params = item(tenantId, brandId, itemId);
      const body = { reviewer: 'person' as const, sound, fixes: [...fixes] };
      return unwrap(await client.POST(`${C}/items/{itemId}/media-review`, { params, body }));
    },
    async upload(tenantId, brandId, origin, body) {
      const response = await bytes(tenantId, brandId, `media/files?origin=${origin}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body,
        duplex: 'half',
      });
      const answer: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw ApiProblem.from(response, answer);
      return answer as ContentMediaFile;
    },
    open: (tenantId, brandId, assetId, range) =>
      bytes(
        tenantId,
        brandId,
        `media/${encodeURIComponent(assetId)}/content`,
        range === undefined ? {} : { headers: { Range: range } },
      ),
    archive: (tenantId, brandId, itemId) =>
      bytes(tenantId, brandId, `items/${encodeURIComponent(itemId)}/media/archive`, {}),
  };
}
