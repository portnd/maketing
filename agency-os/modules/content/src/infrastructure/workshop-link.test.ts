import { Secret } from '@agency-os/config';
import { uuidV7Generator } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import { MAX_WORKSHOP_PATH_CHARS } from '../domain/workshop.js';
import { createWorkshopTickets, WORKSHOP_TICKET_MS } from './workshop-link.js';

const holder = () => ({
  tenantId: uuidV7Generator.next<'TenantId'>(),
  brandId: uuidV7Generator.next<'BrandId'>(),
  userId: uuidV7Generator.next<'UserId'>(),
});
const file = () => ({ ...holder(), path: 'pictures/hand.jpg', sha256: 'ab'.repeat(32) });

function setup(fill = 1) {
  const clock = new ManualClock(new Date('2026-12-18T03:00:00Z'));
  const key = new Secret(Buffer.alloc(32, fill).toString('base64'));
  return { clock, tickets: createWorkshopTickets({ key, clock }) };
}

describe('workshop tickets', () => {
  it('open the workshop of one brand for a quarter of an hour', () => {
    const { clock, tickets } = setup();
    const who = holder();
    const { token, expiresAt } = tickets.download(who);
    expect(expiresAt).toEqual(new Date(clock.now().getTime() + WORKSHOP_TICKET_MS));
    clock.advance(WORKSHOP_TICKET_MS - 1);
    expect(tickets.openDownload(token)).toEqual(who);
    clock.advance(1);
    expect(tickets.openDownload(token)).toBeUndefined();
  });

  it('name one file and its place, and fit the route however long the path', () => {
    const { tickets } = setup();
    const longest = { ...file(), path: `${'a'.repeat(MAX_WORKSHOP_PATH_CHARS - 4)}.jpg` };
    const replacing = [
      { ...longest, replaces: 'cd'.repeat(32) },
      { ...file(), replaces: null },
    ];
    for (const one of [file(), longest, ...replacing]) {
      const { token } = tickets.upload(one);
      expect(token).toMatch(/^[A-Za-z0-9_-]{100,400}$/);
      expect(tickets.openUpload(token)).toEqual(one);
    }
  });

  it('are good for their own purpose only', () => {
    const { tickets } = setup();
    expect(tickets.openUpload(tickets.download(holder()).token)).toBeUndefined();
    expect(tickets.openDownload(tickets.upload(file()).token)).toBeUndefined();
  });

  it('are refused when changed, cut short or signed with another key', () => {
    const { tickets } = setup();
    const { token } = tickets.upload(file());
    const bytes = Buffer.from(token, 'base64url');
    for (const at of [0, 20, 40, 50, 60, 90, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(tickets.openUpload(changed.toString('base64url'))).toBeUndefined();
    }
    for (const bad of ['', token.slice(0, -2), token.slice(0, 40)]) {
      expect(tickets.openUpload(bad)).toBeUndefined();
    }
    expect(setup(2).tickets.openUpload(token)).toBeUndefined();
  });
});
