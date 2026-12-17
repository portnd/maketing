import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { portalAccess, type PortalAccess } from './access';
import { loadDashboard, pendingApprovals, pendingCount } from './loaders';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const NOW = new Date('2026-12-02T03:00:00Z');

const VIEWER = portalAccess({
  role: 'client_viewer',
  permissions: [
    'tenant.read',
    'approval.read',
    'brand.read',
    'analytics.read',
    'booking.read',
    'pipeline.read',
    'content.read',
  ],
});
const NOTHING = portalAccess({ role: 'client_viewer', permissions: [] });

function stubApi() {
  const summary = { week: { start: '2026-11-23', end: '2026-11-29' }, metrics: [] };
  const api = {
    weeklySummary: vi.fn(() => Promise.resolve(summary)),
    listAnomalies: vi.fn(() => Promise.resolve([{ id: 'a1' }])),
    listBookings: vi.fn(() =>
      Promise.resolve([
        { id: 'b1', status: 'requested' },
        { id: 'b2', status: 'confirmed' },
        { id: 'b3', status: 'cancelled' },
      ]),
    ),
    listContent: vi.fn(() =>
      Promise.resolve([
        { id: 'c-new', createdAt: '2026-12-01T00:00:00Z' },
        { id: 'c-old', createdAt: '2026-11-01T00:00:00Z' },
      ]),
    ),
    media: {
      getGuardrails: vi.fn(() =>
        Promise.resolve({ killSwitch: { state: 'stopped', reason: 'overspend' } }),
      ),
    },
    pipeline: {
      listOutreach: vi.fn(() => Promise.resolve([{ id: 'o1', createdAt: '2026-11-20T00:00:00Z' }])),
      listProposals: vi.fn(() => Promise.resolve([])),
      forecast: vi.fn(() =>
        Promise.resolve({
          asOf: '2026-12-02',
          currencies: [
            {
              currency: 'THB',
              months: [],
              openTotalMinor: 100,
              unscheduled: { dealCount: 0, openMinor: 0, weightedMinor: 0 },
              weightedTotalMinor: 50,
              wonCount: 1,
              wonToDateMinor: 200,
            },
          ],
        }),
      ),
    },
  };
  return { api, client: api as unknown as ApiClient, summary };
}

describe('pendingApprovals', () => {
  it('lists content the team passed on and pipeline items pending approval, oldest first', async () => {
    const { api, client } = stubApi();
    const pending = await pendingApprovals(client, T, B, VIEWER);
    expect(api.listContent).toHaveBeenCalledWith(T, B, 'client_review');
    expect(api.pipeline.listOutreach).toHaveBeenCalledWith(T, B, { status: 'pending_approval' });
    expect(api.pipeline.listProposals).toHaveBeenCalledWith(T, B, { status: 'pending_approval' });
    expect(pending.content.map((item) => item.id)).toEqual(['c-old', 'c-new']);
    expect(pendingCount(pending)).toBe(3);
  });

  it('asks for nothing the role may not read', async () => {
    const { api, client } = stubApi();
    const pending = await pendingApprovals(client, T, B, NOTHING);
    expect(pendingCount(pending)).toBe(0);
    expect(api.listContent).not.toHaveBeenCalled();
    expect(api.pipeline.listOutreach).not.toHaveBeenCalled();
    expect(api.pipeline.listProposals).not.toHaveBeenCalled();
  });

  it('skips the pipeline for a role that reads content only', async () => {
    const { api, client } = stubApi();
    const access: PortalAccess = { ...NOTHING, seeContent: true };
    await pendingApprovals(client, T, B, access);
    expect(api.listContent).toHaveBeenCalled();
    expect(api.pipeline.listOutreach).not.toHaveBeenCalled();
  });
});

describe('loadDashboard', () => {
  it('gathers the week, open anomalies, the next 7 days of bookings, approvals and the pipeline', async () => {
    const { api, client, summary } = stubApi();
    const dashboard = await loadDashboard(client, T, B, VIEWER, ['booking', 'pipeline'], NOW);
    expect(api.weeklySummary).toHaveBeenCalledWith(T, B, undefined);
    expect(api.listAnomalies).toHaveBeenCalledWith(T, B, 'open');
    expect(api.listBookings).toHaveBeenCalledWith(T, B, {
      from: '2026-12-02T03:00:00.000Z',
      to: '2026-12-09T03:00:00.000Z',
    });
    expect(dashboard.summary).toBe(summary);
    expect(dashboard.anomalies).toEqual([{ id: 'a1' }]);
    expect(dashboard.upcomingBookings).toBe(2);
    expect(pendingCount(dashboard.pending)).toBe(3);
    expect(dashboard.pipeline).toEqual([
      { currency: 'THB', openMinor: 100, wonToDateMinor: 200, wonCount: 1 },
    ]);
  });

  it('leaves out every section the role may not see, without asking the API', async () => {
    const { api, client } = stubApi();
    const dashboard = await loadDashboard(client, T, B, NOTHING, ['booking', 'pipeline'], NOW);
    expect(dashboard).toEqual({ pending: { content: [], outreach: [], proposals: [] } });
    expect(api.weeklySummary).not.toHaveBeenCalled();
    expect(api.listAnomalies).not.toHaveBeenCalled();
    expect(api.listBookings).not.toHaveBeenCalled();
    expect(api.pipeline.forecast).not.toHaveBeenCalled();
    expect(api.media.getGuardrails).not.toHaveBeenCalled();
  });

  it('reads the ads kill switch for a role that reads media', async () => {
    const { api, client } = stubApi();
    const dashboard = await loadDashboard(client, T, B, { ...NOTHING, seeMedia: true }, [], NOW);
    expect(api.media.getGuardrails).toHaveBeenCalledWith(T, B);
    expect(dashboard.killSwitch).toEqual({ state: 'stopped', reason: 'overspend' });
  });

  it('does not ask for tools the brand has switched off (ADR 0056)', async () => {
    const { api, client } = stubApi();
    const dashboard = await loadDashboard(client, T, B, VIEWER, [], NOW);
    expect(dashboard.upcomingBookings).toBeUndefined();
    expect(dashboard.pipeline).toBeUndefined();
    expect(api.listBookings).not.toHaveBeenCalled();
    expect(api.pipeline.forecast).not.toHaveBeenCalled();
    // Something already waiting for the client is never hidden by a menu switch.
    expect(pendingCount(dashboard.pending)).toBe(3);
  });
});
