import { Secret } from '@agency-os/config';
import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it, vi } from 'vitest';
import type { BrandId, ConnectionId, ConnectionStatus } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import {
  createConnectionsService,
  normaliseGa4Property,
  normaliseMetaAdAccount,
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

  describe('Meta Ads', () => {
    const TOKEN = new Secret(`EAAB${'x'.repeat(60)}`);

    it.each([
      [' 1234567890 ', 'act_1234567890'],
      ['act_42', 'act_42'],
    ])('connects ad account %j as %j, sealing the token with it', async (account, stored) => {
      const { service, mocks } = serviceWith();
      const result = await service.addConnection({
        tenantId: TENANT,
        brandId: BRAND,
        provider: 'meta_ads',
        externalAccount: account,
        actor: ACTOR,
        accessToken: TOKEN,
      });
      expect(result.ok && result.value.externalAccount).toBe(stored);
      expect(mocks.create).toHaveBeenCalledWith({
        tenantId: TENANT,
        brandId: BRAND,
        provider: 'meta_ads',
        externalAccount: stored,
        // META_ADS_POLICY: 13 months of history, UTC.
        historyStart: '2025-11-11',
        actor: ACTOR,
        credential: { secret: TOKEN, label: `Meta ${stored} (read)` },
      });
    });

    it.each(['act_', 'act_12a', 'acct_1', '1234 5678'])(
      'rejects ad account %j',
      async (account) => {
        const { service, mocks } = serviceWith();
        expect(
          await service.addConnection({
            tenantId: TENANT,
            brandId: BRAND,
            provider: 'meta_ads',
            externalAccount: account,
            actor: ACTOR,
            accessToken: TOKEN,
          }),
        ).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { field: 'externalAccount' } },
        });
        expect(mocks.create).not.toHaveBeenCalled();
      },
    );

    it('needs a token for Meta and refuses one for Google sources', async () => {
      const { service, mocks } = serviceWith();
      const noToken = await service.addConnection({
        tenantId: TENANT,
        brandId: BRAND,
        provider: 'meta_ads',
        externalAccount: 'act_1',
        actor: ACTOR,
      });
      const googleWithToken = await service.addConnection({
        tenantId: TENANT,
        brandId: BRAND,
        provider: 'ga4',
        externalAccount: '123',
        actor: ACTOR,
        accessToken: TOKEN,
      });
      for (const result of [noToken, googleWithToken]) {
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { field: 'accessToken' } },
        });
      }
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it.each(['short', 'has spaces in it but is long enough', 'a'.repeat(1025), 'x\n'.repeat(15)])(
      'rejects a token that is not a Graph token (%#), without echoing it',
      async (token) => {
        const { service, mocks } = serviceWith();
        const result = await service.addConnection({
          tenantId: TENANT,
          brandId: BRAND,
          provider: 'meta_ads',
          externalAccount: 'act_1',
          actor: ACTOR,
          accessToken: new Secret(token),
        });
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { field: 'accessToken' } },
        });
        expect(JSON.stringify(result)).not.toContain(token);
        expect(mocks.create).not.toHaveBeenCalled();
      },
    );

    it('normalises the number Ads Manager shows', () => {
      expect(normaliseMetaAdAccount(' 987 ')).toBe('act_987');
      expect(normaliseMetaAdAccount('act_987')).toBe('act_987');
    });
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
