import type { MediaCriterion, MediaOrigin, MediaSound } from '@agency-os/content/contract';
import { z } from 'zod';

/**
 * The media library in the Agency OS API (ADR 0053), as the MCP server uses it. The chat never
 * carries bytes: it hands over an export link and the API copies the file, or gets a signed
 * address to send a local file to (ADR 0055). Who added a file and
 * the rights note (it may name a person) are dropped while parsing.
 */

const uuid = z.uuid();
const int = z.int();

const contentMediaSchema = z
  .object({
    id: uuid,
    kind: z.string(),
    use: z.string(),
    mimeType: z.string(),
    byteSize: int,
    width: int,
    height: int,
    durationMs: int.optional(),
    hasSound: z.boolean().optional(),
    source: z.string(),
    origin: z.string(),
    altText: z.string().optional(),
    createdAt: z.string(),
  })
  .strip();
export type ContentMedia = z.output<typeof contentMediaSchema>;

const listSchema = z.object({ items: z.array(contentMediaSchema) }).strip();

const uploadSchema = z.object({ uploadUrl: z.url(), expiresAt: z.string() }).strip();
export type MediaUpload = z.output<typeof uploadSchema>;

const mediaReviewSchema = z
  .object({
    status: z.string(),
    hasSound: z.boolean(),
    latest: z
      .object({
        id: uuid,
        assetIds: z.array(uuid),
        reviewer: z.string(),
        scores: z.record(z.string(), int).optional(),
        sound: z.string(),
        passed: z.boolean(),
        fixes: z.array(z.string()),
        note: z.string().optional(),
        createdAt: z.string(),
      })
      .strip()
      .optional(),
  })
  .strip();
export type MediaReviewState = z.output<typeof mediaReviewSchema>;

export interface MediaReviewFields {
  readonly scores: Readonly<Partial<Record<MediaCriterion, number | undefined>>>;
  readonly sound: MediaSound;
  readonly fixes: readonly string[];
  readonly note?: string | undefined;
}

export interface MediaDescriptionFields {
  readonly origin?: MediaOrigin | undefined;
  readonly altText?: string | null | undefined;
  readonly rightsNote?: string | null | undefined;
}

export interface ContentMediaApi {
  /** The brand's newest files, or one item's files in order. */
  contentMedia(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly itemId?: string | undefined; readonly limit: number },
  ): Promise<ContentMedia[]>;
  importContentMedia(
    token: string,
    tenantId: string,
    brandId: string,
    fields: MediaDescriptionFields & { readonly url: string; readonly origin: MediaOrigin },
  ): Promise<ContentMedia>;
  /** A signed address that takes the one file with this SHA-256. */
  createMediaUpload(
    token: string,
    tenantId: string,
    brandId: string,
    file: { readonly sha256: string; readonly origin: MediaOrigin },
  ): Promise<MediaUpload>;
  describeContentMedia(
    token: string,
    tenantId: string,
    brandId: string,
    assetId: string,
    fields: MediaDescriptionFields,
  ): Promise<ContentMedia>;
  setItemMedia(
    token: string,
    tenantId: string,
    brandId: string,
    itemId: string,
    assetIds: readonly string[],
  ): Promise<ContentMedia[]>;
  mediaReview(
    token: string,
    tenantId: string,
    brandId: string,
    itemId: string,
  ): Promise<MediaReviewState>;
  /** Always as the agent: a person's own decision is taken in the Ops Console. */
  recordMediaReview(
    token: string,
    tenantId: string,
    brandId: string,
    itemId: string,
    fields: MediaReviewFields,
  ): Promise<MediaReviewState>;
}

type ContentMediaSend = <S extends z.ZodType>(
  token: string,
  request: {
    readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH';
    readonly path: string;
    readonly query?: Record<string, string>;
    readonly body?: unknown;
    readonly timeoutMs?: number;
  },
  schema: S,
) => Promise<z.output<S>>;

/** The API copies a file of up to 200 MB before it answers. */
export const IMPORT_TIMEOUT_MS = 150_000;

const defined = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createContentMediaApi(send: ContentMediaSend): ContentMediaApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/content`;

  return {
    contentMedia: async (token, tenantId, brandId, { itemId, limit }) => {
      const request =
        itemId === undefined
          ? { path: `${base(tenantId, brandId)}/media`, query: { limit: String(limit) } }
          : { path: `${base(tenantId, brandId)}/items/${id(itemId)}/media` };
      return (await send(token, { method: 'GET', ...request }, listSchema)).items;
    },

    importContentMedia: async (token, tenantId, brandId, fields) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/media/imports`,
          body: defined(fields),
          timeoutMs: IMPORT_TIMEOUT_MS,
        },
        contentMediaSchema,
      ),

    createMediaUpload: async (token, tenantId, brandId, file) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/media/uploads`, body: file },
        uploadSchema,
      ),

    describeContentMedia: async (token, tenantId, brandId, assetId, fields) =>
      send(
        token,
        {
          method: 'PATCH',
          path: `${base(tenantId, brandId)}/media/${id(assetId)}`,
          body: defined(fields),
        },
        contentMediaSchema,
      ),

    setItemMedia: async (token, tenantId, brandId, itemId, assetIds) =>
      (
        await send(
          token,
          {
            method: 'PUT',
            path: `${base(tenantId, brandId)}/items/${id(itemId)}/media`,
            body: { assetIds: assetIds.map((assetId) => uuid.parse(assetId)) },
          },
          listSchema,
        )
      ).items,

    mediaReview: (token, tenantId, brandId, itemId) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/items/${id(itemId)}/media-review`,
        },
        mediaReviewSchema,
      ),

    recordMediaReview: (token, tenantId, brandId, itemId, fields) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/items/${id(itemId)}/media-review`,
          body: { reviewer: 'agent', ...defined(fields) },
        },
        mediaReviewSchema,
      ),
  };
}
