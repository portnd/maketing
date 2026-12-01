import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it, vi } from 'vitest';
import type { BrandId, ConnectionId, ConnectionStatus } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import {
  createConnectionsService,
  normaliseGa4Property,
  normaliseSearchConsoleProperty,
  type ConnectionsStore,
  type ConnectionView,
  type NewConnection,
} from './connections-service.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000002' as BrandId;
const CONNECTION = '01938f3e-0000-7000-8000-000000000003' as ConnectionId;
const ACTOR = { type: 'user' as const, id: 'user-1' };

const view = (status: ConnectionStatus): ConnectionView => ({
  id: CONNECTION,
  brandId: BRAND,
  provider: 'search_console',
  externalAccount: 'sc-domain:example.com',
  status,
  historyStart: '2025-08-08' as LocalDate,
  syncedThrough: null,
  lastSyncedAt: null,
  lastError: status === 'needs_attention' ? 'FORBIDDEN: x' : null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
});

function serviceWith(overrides: Partial<ConnectionsStore> = {}) {
  const mocks = {
    list: vi.fn((_ref: Parameters<ConnectionsStore['list']>[0]) =>
      Promise.resolve([view('active')]),
    ),
    create: vi.fn((input: NewConnection) =>
      Promise.resolve(ok({ ...view('active'), externalAccount: input.externalAccount })),
    ),
    get: vi.fn((_ref: Parameters<ConnectionsStore['get']>[0]) =>
      Promise.resolve(view('active') as ConnectionView | undefined),
    ),
    setStatus: vi.fn(
      (
        _ref: Parameters<ConnectionsStore['setStatus']>[0],
        change: Parameters<ConnectionsStore['setStatus']>[1],
      ) => Promise.resolve(view(change.status)),
    ),
  };
  const store: ConnectionsStore = { ...mocks, ...overrides };
  const clock = new ManualClock('2026-12-11T04:00:00Z');
  return { service: createConnectionsService({ store, clock }), mocks };
}

describe('normaliseSearchConsoleProperty', () => {
  it.each([
    ['  https://www.example.com  ', 'https://www.example.com/'],
    ['https://example.com/blog/', 'https://example.com/blog/'],
    ['sc-domain: Example.COM ', 'sc-domain:example.com'],
    ['SC-Domain:example.com', 'sc-domain:example.com'],
    ['example.com', 'example.com'],
  ])('%j → %j', (input, expected) => {
    expect(normaliseSearchConsoleProperty(input)).toBe(expected);
  });
});

describe('normaliseGa4Property', () => {
  it.each([
    [' 123 ', 'properties/123'],
    ['properties/123', 'properties/123'],
    ['G-ABC', 'G-ABC'],
  ])('%j → %j', (input, expected) => {
    expect(normaliseGa4Property(input)).toBe(expected);
  });
});

describe('connections service', () => {
  it('lists the brand connections', async () => {
    const { service, mocks } = serviceWith();
    expect(await service.listConnections({ tenantId: TENANT, brandId: BRAND })).toHaveLength(1);
    expect(mocks.list).toHaveBeenCalledWith({ tenantId: TENANT, brandId: BRAND });
  });

  it.each([
    ['search_console', 'https://example.com', 'https://example.com/', '2025-08-08'],
    ['ga4', ' 123456789 ', 'properties/123456789', '2025-10-10'],
    ['ga4', 'properties/42', 'properties/42', '2025-10-10'],
  ] as const)(
    'connects %s %j as %j with its provider history',
    async (provider, externalAccount, stored, historyStart) => {
      const { service, mocks } = serviceWith();
      const result = await service.addConnection({
        tenantId: TENANT,
        brandId: BRAND,
        provider,
        externalAccount,
        actor: ACTOR,
      });
      expect(result.ok && result.value.externalAccount).toBe(stored);
      expect(mocks.create).toHaveBeenCalledWith({
        tenantId: TENANT,
        brandId: BRAND,
        provider,
        externalAccount: stored,
        historyStart,
        actor: ACTOR,
      });
    },
  );

  it.each([
    ['search_console', 'example.com'],
    ['search_console', 'ftp://example.com/'],
    ['search_console', 'sc-domain:'],
    ['ga4', 'G-ABC123'],
    ['ga4', 'properties/'],
    ['ga4', '12 34'],
  ] as const)('rejects %s %j without storing', async (provider, externalAccount) => {
    const { service, mocks } = serviceWith();
    const result = await service.addConnection({
      tenantId: TENANT,
      brandId: BRAND,
      provider,
      externalAccount,
      actor: ACTOR,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'externalAccount' } },
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('passes store refusals through (duplicate account, unknown brand)', async () => {
    const { service } = serviceWith({
      create: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'dup')))),
    });
    expect(
      await service.addConnection({
        tenantId: TENANT,
        brandId: BRAND,
        provider: 'search_console',
        externalAccount: 'sc-domain:example.com',
        actor: ACTOR,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it.each([
    ['active', 'paused', false],
    ['paused', 'active', true],
    ['needs_attention', 'active', true],
    ['needs_attention', 'paused', false],
  ] as const)('moves %s → %s (clears the error: %s)', async (from, to, clearError) => {
    const { service, mocks } = serviceWith({ get: vi.fn(() => Promise.resolve(view(from))) });
    const result = await service.setStatus({
      tenantId: TENANT,
      brandId: BRAND,
      connectionId: CONNECTION,
      status: to,
      actor: ACTOR,
    });
    expect(result.ok && result.value.status).toBe(to);
    expect(mocks.setStatus).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: CONNECTION }),
      { status: to, clearError, actor: ACTOR },
    );
  });

  it('does nothing when the status is already the one asked for', async () => {
    const { service, mocks } = serviceWith();
    const result = await service.setStatus({
      tenantId: TENANT,
      brandId: BRAND,
      connectionId: CONNECTION,
      status: 'active',
      actor: ACTOR,
    });
    expect(result.ok && result.value.status).toBe('active');
    expect(mocks.setStatus).not.toHaveBeenCalled();
  });

  it.each(['active', 'paused'] as const)('never revives a revoked connection (%s)', async (to) => {
    const { service } = serviceWith({ get: vi.fn(() => Promise.resolve(view('revoked'))) });
    expect(
      await service.setStatus({
        tenantId: TENANT,
        brandId: BRAND,
        connectionId: CONNECTION,
        status: to,
        actor: ACTOR,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('reports an unknown connection', async () => {
    const { service } = serviceWith({ get: vi.fn(() => Promise.resolve(undefined)) });
    expect(
      await service.setStatus({
        tenantId: TENANT,
        brandId: BRAND,
        connectionId: CONNECTION,
        status: 'paused',
        actor: ACTOR,
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
