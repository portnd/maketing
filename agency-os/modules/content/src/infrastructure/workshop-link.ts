import type { Secret } from '@agency-os/config';
import type { Clock, TenantId, UserId } from '@agency-os/kernel';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BrandRef } from '../application/ports.js';
import type { BrandId } from '../domain/content-item.js';

/** How long a worker has to start its download, or to send a file. */
export const WORKSHOP_TICKET_MS = 15 * 60_000;

const ID_BYTES = 16;
const SHA_BYTES = 32;
const HEAD_BYTES = 3 * ID_BYTES + 6;
const SIGN_BYTES = 32;

interface Holder extends BrandRef {
  readonly userId: UserId;
}
export interface WorkshopUpload extends Holder {
  readonly path: string;
  /** Lower-case hex: the one file this ticket takes. */
  readonly sha256: string;
  /** The file it replaces as the sender read it, null for a new one; undefined checks nothing. */
  readonly replaces?: string | null;
}
export interface Ticket {
  readonly token: string;
  readonly expiresAt: Date;
}

export interface WorkshopTickets {
  download(holder: Holder): Ticket;
  openDownload(token: string): Holder | undefined;
  upload(file: WorkshopUpload): Ticket;
  openUpload(token: string): WorkshopUpload | undefined;
}

const toUuid = (bytes: Buffer) =>
  bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/**
 * Signed addresses for a worker that runs commands but must not see a credential (ADR 0063): one
 * opens a brand's workshop, one takes a single file for a single place. Each kind is signed for its
 * own purpose, so a download address never takes a file.
 */
export function createWorkshopTickets(deps: {
  readonly key: Secret;
  readonly clock: Clock;
}): WorkshopTickets {
  const key = Buffer.from(deps.key.reveal(), 'base64');
  const sign = (purpose: string, body: Buffer) =>
    createHmac('sha256', key).update(`agency-os:workshop-${purpose}:v1`).update(body).digest();

  function seal(purpose: string, holder: Holder, rest: readonly Buffer[]): Ticket {
    const expiresAt = new Date(deps.clock.now().getTime() + WORKSHOP_TICKET_MS);
    const head = Buffer.alloc(HEAD_BYTES);
    [holder.tenantId, holder.brandId, holder.userId].forEach((id, index) => {
      Buffer.from(id.replaceAll('-', ''), 'hex').copy(head, index * ID_BYTES);
    });
    head.writeUIntBE(expiresAt.getTime(), 3 * ID_BYTES, 6);
    const body = Buffer.concat([head, ...rest]);
    return {
      token: Buffer.concat([body, sign(purpose, body)]).toString('base64url'),
      expiresAt,
    };
  }

  /** The holder and whatever follows, or undefined when forged, damaged or expired. */
  function unseal(purpose: string, token: string): { holder: Holder; rest: Buffer } | undefined {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.length < HEAD_BYTES + SIGN_BYTES) return undefined;
    const body = bytes.subarray(0, -SIGN_BYTES);
    if (!timingSafeEqual(sign(purpose, body), bytes.subarray(-SIGN_BYTES))) return undefined;
    if (body.readUIntBE(3 * ID_BYTES, 6) <= deps.clock.now().getTime()) return undefined;
    const id = (index: number) => toUuid(body.subarray(index * ID_BYTES, (index + 1) * ID_BYTES));
    return {
      holder: {
        tenantId: id(0) as TenantId,
        brandId: id(1) as BrandId,
        userId: id(2) as UserId,
      },
      rest: body.subarray(HEAD_BYTES),
    };
  }

  return {
    download: (holder) => seal('download', holder, []),
    openDownload: (token) => unseal('download', token)?.holder,
    upload: ({ path, sha256, replaces, ...holder }) =>
      seal('upload', holder, [
        Buffer.from(sha256, 'hex'),
        // 0: no check, 1: a new file, 2: the SHA-256 that follows.
        Buffer.from([replaces === undefined ? 0 : replaces === null ? 1 : 2]),
        typeof replaces === 'string' ? Buffer.from(replaces, 'hex') : Buffer.alloc(SHA_BYTES),
        Buffer.from(path, 'utf8'),
      ]),
    openUpload(token) {
      const opened = unseal('upload', token);
      if (opened === undefined) return undefined;
      const { rest } = opened;
      const check = rest[SHA_BYTES];
      const replaces =
        check === 1
          ? null
          : check === 2
            ? rest.toString('hex', SHA_BYTES + 1, 2 * SHA_BYTES + 1)
            : undefined;
      return {
        ...opened.holder,
        sha256: rest.toString('hex', 0, SHA_BYTES),
        ...(replaces !== undefined && { replaces }),
        path: rest.toString('utf8', 2 * SHA_BYTES + 1),
      };
    },
  };
}
