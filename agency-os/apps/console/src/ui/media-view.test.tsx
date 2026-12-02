// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BudgetChange,
  BudgetProposal,
  CampaignPerformance,
  MediaPerformance,
  PeriodMetrics,
} from '../server/api/media-client';
import {
  ADS_MANAGER_NOTE,
  formatBasisPointChange,
  formatRoas,
  killSwitchReasonLabel,
  killSwitchStateLabel,
  proposalStatusLabel,
  violationLabel,
} from './media-labels';
import {
  KillSwitchStatus,
  PerformanceTable,
  ProjectionTable,
  ProposalChanges,
  ProposalList,
} from './media-view';

afterEach(cleanup);

const B = '01938f3e-0000-7000-8000-000000000002';
const PROPOSAL = '01938f3e-0000-7000-8000-0000000000c1';
const AT = '2026-12-01T03:00:00.000Z';

const period = (overrides: Partial<PeriodMetrics> = {}): PeriodMetrics => ({
  spendMinor: 700_000,
  leads: 35,
  purchases: 4,
  purchaseValueMinor: 2_000_000,
  cplMinor: 20_000,
  roasBp: 28_571,
  ...overrides,
});
const trend = { spendBp: 1_000, leadsBp: 2_500, purchasesBp: 0, cplBp: -1_250, roasBp: null };

const campaign = (overrides: Partial<CampaignPerformance> = {}): CampaignPerformance => ({
  campaignId: '120000000001',
  campaignName: '<b>Retreat</b> leads',
  currency: 'THB',
  current: period(),
  previous: period(),
  trend,
  averageDailySpendMinor: 100_000,
  automationAllowed: true,
  ...overrides,
});

const view = (overrides: Partial<MediaPerformance> = {}): MediaPerformance => ({
  windowDays: 7,
  asOf: '2026-12-02',
  current: { from: '2026-11-26', to: '2026-12-02' },
  previous: { from: '2026-11-19', to: '2026-11-25' },
  budgetMonth: { month: '2026-12', remainingDays: 29 },
  campaigns: [campaign()],
  currencies: [
    {
      currency: 'THB',
      current: period(),
      previous: period(),
      trend,
      monthToDateSpendMinor: 200_000,
    },
  ],
  complete: true,
  guardrailsConfigured: true,
  killSwitch: { state: 'active' },
  ...overrides,
});

const change = (overrides: Partial<BudgetChange> = {}): BudgetChange => ({
  campaignId: '120000000001',
  campaignName: 'Retreat leads',
  currency: 'THB',
  currentDailyBudgetMinor: 100_000,
  proposedDailyBudgetMinor: 120_000,
  deltaMinor: 20_000,
  changeBp: 2_000,
  cited: campaign(),
  ...overrides,
});

const proposal = (overrides: Partial<BudgetProposal> = {}): BudgetProposal => ({
  id: PROPOSAL,
  brandId: B,
  status: 'pending_approval',
  windowDays: 7,
  asOf: '2026-12-02',
  changes: [change()],
  projections: [],
  rationale: 'CPL ลดลง',
  allowedActions: ['approve', 'reject'],
  createdBy: { type: 'user', id: 'u1' },
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

describe('media labels', () => {
  it('names statuses, switch states, reasons and violations in Thai, unknown values as-is', () => {
    expect(proposalStatusLabel('applied_manually')).toBe('ปรับใน Ads Manager แล้ว');
    expect(killSwitchStateLabel('stopped')).toBe('หยุดโฆษณาแล้ว');
    expect(killSwitchReasonLabel('overspend')).toBe('ใช้งบเกิน');
    expect(violationLabel('daily_cap_exceeded')).toBe('เกินเพดานงบรายวัน');
    expect(proposalStatusLabel('archived')).toBe('archived');
  });

  it.each<[number | null, string]>([
    [null, '-'],
    [0, '0%'],
    [1_250, '+12.5%'],
    [-3_000, '-30%'],
    [1, '+0.01%'],
  ])('formats %j basis points of change as %s', (bp, expected) => {
    expect(formatBasisPointChange(bp)).toBe(expected);
  });

  it.each<[number | null, string]>([
    [null, '-'],
    [10_000, '1.00×'],
    [28_571, '2.86×'],
  ])('formats a ROAS of %j basis points as %s', (bp, expected) => {
    expect(formatRoas(bp)).toBe(expected);
  });

  it('says the kill switch does not pause ads in Ads Manager', () => {
    expect(ADS_MANAGER_NOTE).toContain('Meta Ads Manager');
    expect(ADS_MANAGER_NOTE).toContain('ยังไม่ได้หยุดโฆษณาให้');
  });
});

describe('KillSwitchStatus', () => {
  it('shows a stopped switch with its reason as an alert carrying the Ads Manager note', () => {
    render(
      <KillSwitchStatus killSwitch={{ state: 'stopped', reason: 'overspend', changedAt: AT }} />,
    );
    expect(screen.getByText('หยุดโฆษณาแล้ว')).toBeTruthy();
    expect(screen.getByText(/เหตุผล: ใช้งบเกิน · เมื่อ/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(ADS_MANAGER_NOTE);
  });

  it('shows a switch never used without a reason and without an alert', () => {
    render(<KillSwitchStatus killSwitch={{ state: 'active' }} />);
    expect(screen.getByText('เปิดรับข้อเสนองบ')).toBeTruthy();
    expect(screen.queryByText(/เหตุผล/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(ADS_MANAGER_NOTE)).toBeTruthy();
  });
});

describe('PerformanceTable', () => {
  it('lists each campaign with its numbers and trends, names as text, totals per currency', () => {
    const { container } = render(<PerformanceTable view={view()} />);
    expect(container.querySelector('b')).toBeNull();
    const row = screen.getByText('<b>Retreat</b> leads').closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText('120000000001 · อยู่ในรายการที่อนุญาต')).toBeTruthy();
    expect(cells.getByText('7,000.00 THB')).toBeTruthy();
    expect(cells.getByText('+10%')).toBeTruthy();
    expect(cells.getByText('200.00 THB')).toBeTruthy();
    expect(cells.getByText('-12.5%')).toBeTruthy();
    expect(cells.getByText('2.86×')).toBeTruthy();
    expect(screen.getByText('รวม THB · เดือนนี้ใช้ไป 2,000.00 THB')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows "-" for CPL without leads and leaves out the allow-list mark', () => {
    render(
      <PerformanceTable
        view={view({
          campaigns: [
            campaign({ automationAllowed: false, current: period({ leads: 0, cplMinor: null }) }),
          ],
        })}
      />,
    );
    expect(screen.getByText('120000000001')).toBeTruthy();
    const row = screen.getByText('120000000001').closest('tr') as HTMLElement;
    expect(within(row).getAllByText('-').length).toBeGreaterThan(0);
  });

  it('warns that an incomplete view cannot carry a proposal', () => {
    render(<PerformanceTable view={view({ complete: false })} />);
    expect(screen.getByRole('alert').textContent).toContain('ระบบจะไม่รับข้อเสนองบ');
  });

  it('says when there are no Meta ads in the window', () => {
    render(<PerformanceTable view={view({ campaigns: [], currencies: [] })} />);
    expect(screen.getByText('ยังไม่มีข้อมูลโฆษณา Meta ในช่วงนี้')).toBeTruthy();
  });
});

describe('ProposalList', () => {
  it('links each proposal to its page with its status', () => {
    render(
      <ProposalList proposals={[proposal()]} proposalHref={(id) => `/media/proposals/${id}`} />,
    );
    const link = screen.getByRole('link', { name: 'ปรับงบ 1 แคมเปญ' });
    expect(link.getAttribute('href')).toBe(`/media/proposals/${PROPOSAL}`);
    expect(screen.getByText('รออนุมัติ')).toBeTruthy();
    expect(screen.getByText(/ข้อมูล 7 วันถึง/)).toBeTruthy();
  });

  it('says when there are none yet', () => {
    render(<ProposalList proposals={[]} proposalHref={(id) => id} />);
    expect(screen.getByText(/ยังไม่มีข้อเสนอปรับงบ/)).toBeTruthy();
  });
});

describe('ProposalChanges', () => {
  it('shows the budget read in Ads Manager, the proposal, the delta and the cited numbers', () => {
    render(
      <ProposalChanges
        changes={[
          change(),
          change({
            campaignId: '120000000002',
            proposedDailyBudgetMinor: 80_000,
            deltaMinor: -20_000,
            changeBp: -2_000,
            cited: null,
          }),
        ]}
      />,
    );
    const [first, second] = screen.getAllByRole('row').slice(1) as [HTMLElement, HTMLElement];
    // The budget read in Ads Manager, and the cited average daily spend (equal here).
    expect(within(first).getAllByText('1,000.00 THB')).toHaveLength(2);
    expect(within(first).getByText('1,200.00 THB')).toBeTruthy();
    expect(within(first).getByText('+200.00 THB (+20%)')).toBeTruthy();
    expect(within(first).getByText('200.00 THB (-12.5%)')).toBeTruthy();
    expect(within(first).getByText('35 (+25%)')).toBeTruthy();
    expect(within(second).getByText('-200.00 THB (-20%)')).toBeTruthy();
    expect(within(second).getByText('ไม่มีตัวเลขอ้างอิง')).toBeTruthy();
  });
});

describe('ProjectionTable', () => {
  it('shows projected daily and monthly spend against the caps, or alone without a cap', () => {
    render(
      <ProjectionTable
        projections={[
          {
            currency: 'THB',
            proposedDailyMinor: 120_000,
            otherCampaignsDailyMinor: 0,
            projectedDailyMinor: 120_000,
            dailyCapMinor: 500_000,
            monthToDateSpendMinor: 200_000,
            remainingDays: 29,
            projectedMonthlyMinor: 3_680_000,
            monthlyCapMinor: 15_000_000,
          },
          {
            currency: 'USD',
            proposedDailyMinor: 1_000,
            otherCampaignsDailyMinor: 0,
            projectedDailyMinor: 1_000,
            dailyCapMinor: null,
            monthToDateSpendMinor: 0,
            remainingDays: 29,
            projectedMonthlyMinor: 29_000,
            monthlyCapMinor: null,
          },
        ]}
      />,
    );
    expect(
      screen.getByText(
        'THB: งบรายวันหลังปรับ 1,200.00 THB / 5,000.00 THB · ประมาณการทั้งเดือน 36,800.00 THB / 150,000.00 THB (เหลือ 29 วัน)',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/USD: งบรายวันหลังปรับ 10.00 USD · /)).toBeTruthy();
  });

  it('renders nothing without projections', () => {
    const { container } = render(<ProjectionTable projections={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
