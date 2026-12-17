import { Secret } from '@agency-os/config';
import type { Clock, TenantId, UserId } from '@agency-os/kernel';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AssetRef } from '../application/media-ports.js';
import type { BrandRef } from '../application/ports.js';
import type { BrandId } from '../domain/content-item.js';
import { MEDIA_ORIGINS, type MediaAssetId, type MediaOrigin } from '../domain/media.js';

/** How long Instagram has to fetch an image (ADR 0053 §4). */
export const MEDIA_LINK_MS = 3_600_000;

const KEY_BYTES = 32;
/** MEDIA_LINK_KEY: 32 random bytes in base64, the same for the API and the worker. */
export const mediaLinkKeySchema = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === KEY_BYTES, 'must be 32 base64 bytes')
  .transform((value) => new Secret(value));

const ID_BYTES = 16;
const BODY_BYTES = 3 * ID_BYTES + 6;
const TOKEN_BYTES = BODY_BYTES + 32;

const fromUuid = (id: string): Buffer => Buffer.from(id.replaceAll('-', ''), 'hex');

function toUuid(bytes: Buffer): string {
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/**
 * Signed addresses for single files, so a platform without our sign-in can fetch an image for an
 * hour and nothing else. The token names the file and its expiry and is signed with HMAC-SHA256;
 * nobody can make or change one without the key.
 */
export function createMediaLinks(deps: { readonly key: Secret; readonly clock: Clock }): {
  create(ref: AssetRef): string;
  /** The file a token opens, or undefined when it is forged, damaged or expired. */
  open(token: string): AssetRef | undefined;
} {
  const key = Buffer.from(deps.key.reveal(), 'base64');
  const sign = (body: Buffer) =>
    createHmac('sha256', key).update('agency-os:media-link:v1').update(body).digest();

  return {
    create(ref) {
      const body = Buffer.alloc(BODY_BYTES);
      [ref.tenantId, ref.brandId, ref.assetId].forEach((id, index) => {
        fromUuid(id).copy(body, index * ID_BYTES);
      });
      body.writeUIntBE(deps.clock.now().getTime() + MEDIA_LINK_MS, 3 * ID_BYTES, 6);
      return Buffer.concat([body, sign(body)]).toString('base64url');
    },

    open(token) {
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length !== TOKEN_BYTES) return undefined;
      const body = bytes.subarray(0, BODY_BYTES);
      if (!timingSafeEqual(sign(body), bytes.subarray(BODY_BYTES))) return undefined;
      if (body.readUIntBE(3 * ID_BYTES, 6) <= deps.clock.now().getTime()) return undefined;
      const id = (index: number) => toUuid(body.subarray(index * ID_BYTES, (index + 1) * ID_BYTES));
      return {
        tenantId: id(0) as TenantId,
        brandId: id(1) as BrandId,
        assetId: id(2) as MediaAssetId,
      };
    },
  };
}

/** How long a chat has to send the file it asked an address for (ADR 0055). */
export const UPLOAD_TICKET_MS = 15 * 60_000;

const SHA_BYTES = 32;
const SHA_AT = 3 * ID_BYTES;
const ORIGIN_AT = SHA_AT + SHA_BYTES;
const UPLOAD_BODY_BYTES = ORIGIN_AT + 1 + 6;
const UPLOAD_TOKEN_BYTES = UPLOAD_BODY_BYTES + 32;

export interface UploadTicket extends BrandRef {
  readonly userId: UserId;
  /** Lower-case hex: the one file this ticket takes. */
  readonly sha256: string;
  readonly origin: MediaOrigin;
}

/**
 * Signed addresses that take one file (ADR 0055): a chat asks for one as the signed-in person and
 * sends the bytes straight to the API, without a credential in the command. The ticket names the
 * file by its SHA-256, so whoever sees the address can send that same file again and nothing else.
 */
export function createUploadTickets(deps: { readonly key: Secret; readonly clock: Clock }): {
  create(ticket: UploadTicket): { readonly token: string; readonly expiresAt: Date };
  /** What a token allows, or undefined when it is forged, damaged or expired. */
  open(token: string): UploadTicket | undefined;
} {
  const key = Buffer.from(deps.key.reveal(), 'base64');
  const sign = (body: Buffer) =>
    createHmac('sha256', key).update('agency-os:media-upload:v1').update(body).digest();

  return {
    create(ticket) {
      const body = Buffer.alloc(UPLOAD_BODY_BYTES);
      [ticket.tenantId, ticket.brandId, ticket.userId].forEach((id, index) => {
        fromUuid(id).copy(body, index * ID_BYTES);
      });
      Buffer.from(ticket.sha256, 'hex').copy(body, SHA_AT);
      body.writeUInt8(MEDIA_ORIGINS.indexOf(ticket.origin), ORIGIN_AT);
      const expiresAt = new Date(deps.clock.now().getTime() + UPLOAD_TICKET_MS);
      body.writeUIntBE(expiresAt.getTime(), ORIGIN_AT + 1, 6);
      return { token: Buffer.concat([body, sign(body)]).toString('base64url'), expiresAt };
    },

    open(token) {
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length !== UPLOAD_TOKEN_BYTES) return undefined;
      const body = bytes.subarray(0, UPLOAD_BODY_BYTES);
      if (!timingSafeEqual(sign(body), bytes.subarray(UPLOAD_BODY_BYTES))) return undefined;
      if (body.readUIntBE(ORIGIN_AT + 1, 6) <= deps.clock.now().getTime()) return undefined;
      const origin = MEDIA_ORIGINS[body.readUInt8(ORIGIN_AT)];
      /* v8 ignore next -- only a ticket made above is signed, and it names a known origin */
      if (origin === undefined) return undefined;
      const id = (index: number) => toUuid(body.subarray(index * ID_BYTES, (index + 1) * ID_BYTES));
      return {
        tenantId: id(0) as TenantId,
        brandId: id(1) as BrandId,
        userId: id(2) as UserId,
        sha256: body.toString('hex', SHA_AT, ORIGIN_AT),
        origin,
      };
    },
  };
}
