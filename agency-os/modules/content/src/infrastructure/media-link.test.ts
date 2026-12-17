import { Secret } from '@agency-os/config';
import { uuidV7Generator } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import {
  createMediaLinks,
  createUploadTickets,
  MEDIA_LINK_MS,
  mediaLinkKeySchema,
  UPLOAD_TICKET_MS,
} from './media-link.js';

const secret = (fill: number) => new Secret(Buffer.alloc(32, fill).toString('base64'));
const ref = () => ({
  tenantId: uuidV7Generator.next<'TenantId'>(),
  brandId: uuidV7Generator.next<'BrandId'>(),
  assetId: uuidV7Generator.next<'MediaAssetId'>(),
});

describe('media links', () => {
  it('takes a key of 32 random bytes only', () => {
    const good = Buffer.alloc(32, 7).toString('base64');
    expect(mediaLinkKeySchema.parse(good).reveal()).toBe(good);
    expect(mediaLinkKeySchema.safeParse('short').success).toBe(false);
  });

  it('opens the file it was made for, for an hour', () => {
    const clock = new ManualClock(new Date('2026-12-17T03:00:00Z'));
    const links = createMediaLinks({ key: secret(1), clock });
    const file = ref();
    const token = links.create(file);
    expect(token).toMatch(/^[A-Za-z0-9_-]{100,200}$/);
    expect(links.open(token)).toEqual(file);
    clock.advance(MEDIA_LINK_MS - 1);
    expect(links.open(token)).toEqual(file);
    clock.advance(1);
    expect(links.open(token)).toBeUndefined();
  });

  it('refuses a token that was changed, cut short or signed with another key', () => {
    const clock = new ManualClock(new Date('2026-12-17T03:00:00Z'));
    const links = createMediaLinks({ key: secret(1), clock });
    const bytes = Buffer.from(links.create(ref()), 'base64url');
    for (const at of [0, 20, 40, 50, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(links.open(changed.toString('base64url'))).toBeUndefined();
    }
    expect(links.open(bytes.subarray(0, -1).toString('base64url'))).toBeUndefined();
    expect(links.open('')).toBeUndefined();
    const other = createMediaLinks({ key: secret(2), clock });
    expect(links.open(other.create(ref()))).toBeUndefined();
  });
});

describe('upload tickets', () => {
  const ticket = () => ({
    tenantId: uuidV7Generator.next<'TenantId'>(),
    brandId: uuidV7Generator.next<'BrandId'>(),
    userId: uuidV7Generator.next<'UserId'>(),
    sha256: 'ab'.repeat(32),
    origin: 'ai_generated' as const,
  });
  const setup = (fill = 1) => {
    const clock = new ManualClock(new Date('2026-12-17T03:00:00Z'));
    return { clock, tickets: createUploadTickets({ key: secret(fill), clock }) };
  };

  it('names one person, brand, origin and file, for a quarter of an hour', () => {
    const { clock, tickets } = setup();
    const made = ticket();
    const { token, expiresAt } = tickets.create(made);
    expect(expiresAt).toEqual(new Date('2026-12-17T03:15:00Z'));
    expect(token).toMatch(/^[A-Za-z0-9_-]{100,200}$/);
    expect(tickets.open(token)).toEqual(made);
    clock.advance(UPLOAD_TICKET_MS);
    expect(tickets.open(token)).toBeUndefined();
  });

  it('refuses a changed or cut token, another key, and a link made for reading', () => {
    const { clock, tickets } = setup();
    const bytes = Buffer.from(tickets.create(ticket()).token, 'base64url');
    for (let at = 0; at < bytes.length; at += 7) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(tickets.open(changed.toString('base64url'))).toBeUndefined();
    }
    expect(tickets.open(bytes.subarray(0, -1).toString('base64url'))).toBeUndefined();
    expect(tickets.open('')).toBeUndefined();
    expect(tickets.open(setup(2).tickets.create(ticket()).token)).toBeUndefined();
    const links = createMediaLinks({ key: secret(1), clock });
    expect(tickets.open(links.create(ref()))).toBeUndefined();
    expect(links.open(bytes.toString('base64url'))).toBeUndefined();
  });
});
