import { Secret } from '@agency-os/config';
import { type Clock, type TenantId } from '@agency-os/kernel';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AssetRef } from '../application/media-ports.js';
import type { BrandId } from '../domain/content-item.js';
import type { MediaAssetId } from '../domain/media.js';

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
