/** The catalogue and schedules against PostgreSQL 17: constraints, audit, brand scoping. */
import type { Database } from '@agency-os/db';
import { ManualClock, withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProviderId, TimeOffId } from '../src/domain/ids.js';
import {
  ACTOR,
  adminUrl,
  appUrl,
  count,
  database,
  expectOk,
  ids,
  newBrand,
  services,
  type Services,
} from './support.js';

const SERVICE = {
  name: 'Corporate workshop',
  durationMinutes: 120,
  bufferMinutes: 30,
  priceMinor: 2_500_000,
  currency: 'THB',
  audience: 'b2b' as const,
  active: true,
};

describe('catalogue service (PostgreSQL)', () => {
  let db: Database;
  let svc: Services;
  const clock = new ManualClock('2026-12-01T00:00:00Z');

  beforeAll(() => {
    db = database(appUrl, 'booking-catalogue-tests');
    svc = services(db, clock);
  });

  afterAll(async () => {
    await db.destroy();
  });

  const actions = (tenantId: string) =>
    withClient(adminUrl, async (client) => {
      const result = await client.query<{ action: string }>(
        'SELECT action FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
        [tenantId],
      );
      return result.rows.map((row) => row.action);
    });

  it('creates, lists and updates services, and audits each change', async () => {
    const scope = await newBrand();
    const created = expectOk(await svc.catalogue.createService(scope, SERVICE, ACTOR));
    expect(created).toMatchObject(SERVICE);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    const updated = expectOk(
      await svc.catalogue.updateService(
        scope,
        created.id,
        { ...SERVICE, priceMinor: 3_000_000, active: false },
        ACTOR,
      ),
    );
    expect(updated).toMatchObject({ priceMinor: 3_000_000, active: false });
    expect(await svc.catalogue.listServices(scope)).toEqual([updated]);
    expect(await actions(scope.tenantId)).toEqual([
      'booking.service_created',
      'booking.service_updated',
    ]);
  });

  it('refuses invalid input before touching the database', async () => {
    const scope = await newBrand();
    expect(
      await svc.catalogue.createService(scope, { ...SERVICE, durationMinutes: 3 }, ACTOR),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(await actions(scope.tenantId)).toEqual([]);
  });

  it('refuses invalid updates before touching the database', async () => {
    const scope = await newBrand();
    const service = expectOk(await svc.catalogue.createService(scope, SERVICE, ACTOR));
    const provider = expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    );
    const area = expectOk(
      await svc.catalogue.createArea(
        scope,
        { name: 'Silom', travelMinutes: 20, active: true },
        ACTOR,
      ),
    );
    for (const result of [
      await svc.catalogue.updateService(scope, service.id, { ...SERVICE, currency: 'baht' }, ACTOR),
      await svc.catalogue.createProvider(
        scope,
        { displayName: ' ', active: true, serviceIds: [] },
        ACTOR,
      ),
      await svc.catalogue.updateProvider(
        scope,
        provider.id,
        { displayName: '', active: true, serviceIds: [] },
        ACTOR,
      ),
      await svc.catalogue.updateArea(
        scope,
        area.id,
        { name: '', travelMinutes: 20, active: true },
        ACTOR,
      ),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    }
    expect(await actions(scope.tenantId)).toEqual([
      'booking.service_created',
      'booking.provider_created',
      'booking.area_created',
    ]);
  });

  it('keeps names unique per brand, ignoring case', async () => {
    const scope = await newBrand();
    expectOk(await svc.catalogue.createService(scope, SERVICE, ACTOR));
    expect(
      await svc.catalogue.createService(scope, { ...SERVICE, name: 'CORPORATE WORKSHOP' }, ACTOR),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT', details: { field: 'name' } } });
    expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    );
    expect(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT', details: { field: 'displayName' } } });
    // Another brand may reuse the name.
    expectOk(await svc.catalogue.createService(await newBrand(), SERVICE, ACTOR));
  });

  it('answers not found for a brand that does not exist and for unknown rows', async () => {
    const scope = await newBrand();
    const missingBrand = { ...scope, brandId: ids.next<'BrandId'>() };
    expect(await svc.catalogue.createService(missingBrand, SERVICE, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const unknown = ids.next<'ServiceId'>();
    expect(await svc.catalogue.updateService(scope, unknown, SERVICE, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(
      await svc.catalogue.updateProvider(
        scope,
        ids.next<'ProviderId'>(),
        { displayName: 'X', active: true, serviceIds: [] },
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await svc.catalogue.updateArea(
        scope,
        ids.next<'AreaId'>(),
        { name: 'X', travelMinutes: 0, active: true },
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('links providers to services of the same brand only', async () => {
    const scope = await newBrand();
    const service = expectOk(await svc.catalogue.createService(scope, SERVICE, ACTOR));
    const provider = expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [service.id] },
        ACTOR,
      ),
    );
    expect(provider.serviceIds).toEqual([service.id]);
    const otherBrand = await newBrand();
    const foreign = expectOk(await svc.catalogue.createService(otherBrand, SERVICE, ACTOR));
    expect(
      await svc.catalogue.updateProvider(
        scope,
        provider.id,
        { displayName: 'Ploy', active: true, serviceIds: [foreign.id] },
        ACTOR,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'serviceIds' } },
    });
    const renamed = expectOk(
      await svc.catalogue.updateProvider(
        scope,
        provider.id,
        { displayName: 'Ploy S.', active: false, serviceIds: [] },
        ACTOR,
      ),
    );
    expect(renamed).toMatchObject({ displayName: 'Ploy S.', active: false, serviceIds: [] });
    expect(await svc.catalogue.listProviders(scope)).toEqual([renamed]);
  });

  it('creates and updates areas', async () => {
    const scope = await newBrand();
    const area = expectOk(
      await svc.catalogue.createArea(
        scope,
        { name: 'Thonglor', travelMinutes: 45, active: true },
        ACTOR,
      ),
    );
    const updated = expectOk(
      await svc.catalogue.updateArea(
        scope,
        area.id,
        { name: 'Thong Lo', travelMinutes: 40, active: true },
        ACTOR,
      ),
    );
    expect(await svc.catalogue.listAreas(scope)).toEqual([updated]);
    expect(
      await svc.catalogue.createArea(scope, { name: 'x', travelMinutes: 7, active: true }, ACTOR),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
  });

  it('replaces weekly hours wholesale and reads them back sorted', async () => {
    const scope = await newBrand();
    const provider = expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    );
    const week = [
      { weekday: 3, startMinute: 600, endMinute: 900 },
      { weekday: 1, startMinute: 540, endMinute: 720 },
    ];
    expectOk(await svc.catalogue.replaceWeeklyHours(scope, provider.id, week, ACTOR));
    expect(await svc.catalogue.getWeeklyHours(scope, provider.id)).toEqual({
      ok: true,
      value: [week[1], week[0]],
    });
    expectOk(await svc.catalogue.replaceWeeklyHours(scope, provider.id, [], ACTOR));
    expect(await svc.catalogue.getWeeklyHours(scope, provider.id)).toEqual({ ok: true, value: [] });
    expect(
      await svc.catalogue.replaceWeeklyHours(
        scope,
        provider.id,
        [
          { weekday: 1, startMinute: 540, endMinute: 720 },
          { weekday: 1, startMinute: 600, endMinute: 800 },
        ],
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    const unknown = ids.next<'ProviderId'>() as ProviderId;
    expect(await svc.catalogue.getWeeklyHours(scope, unknown)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await svc.catalogue.replaceWeeklyHours(scope, unknown, [], ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('rejects overlapping weekly windows in the database too', async () => {
    const scope = await newBrand();
    const provider = expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    );
    await expect(
      withClient(adminUrl, (client) =>
        client.query(
          `INSERT INTO booking.weekly_hours (id, tenant_id, brand_id, provider_id, weekday, start_minute, end_minute)
           VALUES ($1, $3, $4, $5, 1, 540, 720), ($2, $3, $4, $5, 1, 700, 800)`,
          [ids.next(), ids.next(), scope.tenantId, scope.brandId, provider.id],
        ),
      ),
    ).rejects.toThrow(/weekly_hours_no_overlap/);
  });

  it('adds, lists and removes time off; past absences drop off the list', async () => {
    const scope = await newBrand();
    const provider = expectOk(
      await svc.catalogue.createProvider(
        scope,
        { displayName: 'Ploy', active: true, serviceIds: [] },
        ACTOR,
      ),
    );
    const past = expectOk(
      await svc.catalogue.addTimeOff(
        scope,
        provider.id,
        { startsAt: new Date('2026-11-01T00:00:00Z'), endsAt: new Date('2026-11-02T00:00:00Z') },
        ACTOR,
      ),
    );
    const holiday = expectOk(
      await svc.catalogue.addTimeOff(
        scope,
        provider.id,
        {
          startsAt: new Date('2026-12-31T17:00:00Z'),
          endsAt: new Date('2027-01-01T17:00:00Z'),
          note: 'New Year',
        },
        ACTOR,
      ),
    );
    expect(holiday).toMatchObject({ note: 'New Year', providerId: provider.id });
    expect(await svc.catalogue.listTimeOff(scope, provider.id)).toEqual({
      ok: true,
      value: [holiday],
    });
    expectOk(await svc.catalogue.removeTimeOff(scope, provider.id, holiday.id, ACTOR));
    expect(await svc.catalogue.listTimeOff(scope, provider.id)).toEqual({ ok: true, value: [] });
    expect(await svc.catalogue.removeTimeOff(scope, provider.id, holiday.id, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(
      await count('SELECT count(*)::int AS n FROM booking.time_off WHERE id = $1', [past.id]),
    ).toBe(1);
    const unknown = ids.next<'ProviderId'>() as ProviderId;
    expect(await svc.catalogue.listTimeOff(scope, unknown)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(
      await svc.catalogue.addTimeOff(
        scope,
        unknown,
        { startsAt: new Date('2026-12-02T00:00:00Z'), endsAt: new Date('2026-12-03T00:00:00Z') },
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await svc.catalogue.addTimeOff(
        scope,
        provider.id,
        { startsAt: new Date('2026-12-03T00:00:00Z'), endsAt: new Date('2026-12-02T00:00:00Z') },
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await svc.catalogue.removeTimeOff(
        scope,
        provider.id,
        ids.next<'TimeOffId'>() as TimeOffId,
        ACTOR,
      ),
    ).toMatchObject({
      ok: false,
    });
  });

  it('defaults the cancellation policy to 24 hours and saves a brand’s own', async () => {
    const scope = await newBrand();
    expect(await svc.catalogue.getSettings(scope)).toEqual({ lateCancellationHours: 24 });
    expect(await svc.catalogue.updateSettings(scope, { lateCancellationHours: 48 }, ACTOR)).toEqual(
      {
        ok: true,
        value: { lateCancellationHours: 48 },
      },
    );
    expectOk(await svc.catalogue.updateSettings(scope, { lateCancellationHours: 12 }, ACTOR));
    expect(await svc.catalogue.getSettings(scope)).toEqual({ lateCancellationHours: 12 });
    expect(
      await svc.catalogue.updateSettings(scope, { lateCancellationHours: 1000 }, ACTOR),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await count('SELECT count(*)::int AS n FROM booking.settings WHERE tenant_id = $1', [
        scope.tenantId,
      ]),
    ).toBe(1);
  });

  it('never shows or changes another tenant’s catalogue', async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    const service = expectOk(await svc.catalogue.createService(theirs, SERVICE, ACTOR));
    const borrowed = { tenantId: mine.tenantId, brandId: theirs.brandId };
    expect(await svc.catalogue.listServices(borrowed)).toEqual([]);
    expect(await svc.catalogue.updateService(borrowed, service.id, SERVICE, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });
});
