// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Booking, ContentItem, MetricSummary } from '../server/api/client';
import type { Outreach, Proposal } from '../server/api/pipeline-client';
import {
  BookingList,
  KeyNumbers,
  PendingList,
  PipelineSummary,
  PreviewBanner,
  SectionCard,
  StatTile,
} from './portal-view';

afterEach(cleanup);

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const PORTAL = `/portal/t/${T}/brands/${B}`;

describe('PreviewBanner', () => {
  it('tells staff they see the portal as their own role and links back', () => {
    render(<PreviewBanner role="นักวางกลยุทธ์" consoleHref={`/t/${T}`} />);
    expect(screen.getByRole('note').textContent).toContain('ในฐานะนักวางกลยุทธ์');
    expect(screen.getByRole('link', { name: 'กลับไปที่คอนโซล' }).getAttribute('href')).toBe(`/t/${T}`);
  });
});

describe('StatTile', () => {
  it('shows a number with its caption, as a link when given one', () => {
    render(<StatTile label="รออนุมัติ" value="3" href={`${PORTAL}/approvals`} hint="รายการ" />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(`${PORTAL}/approvals`);
    expect(link.textContent).toBe('รออนุมัติ3รายการ');
  });

  it('is plain text without a link', () => {
    render(<StatTile label="การจอง" value="0" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('0')).toBeTruthy();
  });
});

describe('KeyNumbers', () => {
  const metrics: MetricSummary[] = [
    {
      metric: 'search_clicks',
      thisWeek: 1200,
      lastWeek: 1000,
      fourWeekAverage: 900,
      changeVsLastWeekPct: 20,
    },
    {
      metric: 'revenue',
      currency: 'THB',
      thisWeek: 1_500_000,
      lastWeek: 2_000_000,
      fourWeekAverage: 1,
      changeVsLastWeekPct: -25,
    },
    { metric: 'sessions', thisWeek: 5, lastWeek: 0, fourWeekAverage: 0 },
  ];

  it('shows each metric this week with its change from last week', () => {
    render(<KeyNumbers metrics={metrics} />);
    const clicks = screen.getByRole('listitem', { name: 'คลิกจาก Google Search' });
    expect(clicks.textContent).toContain('1,200');
    expect(clicks.textContent).toContain('+20%');
    const revenue = screen.getByRole('listitem', { name: 'รายได้ (GA4)' });
    expect(revenue.textContent).toContain('15,000.00 THB');
    expect(revenue.textContent).toContain('-25%');
    expect(screen.getByRole('listitem', { name: 'เซสชันบนเว็บไซต์' }).textContent).toContain(
      'เทียบสัปดาห์ก่อน -',
    );
  });

  it('explains an empty week instead of showing zeros', () => {
    render(<KeyNumbers metrics={[]} />);
    expect(screen.getByText(/ยังไม่มีตัวเลขของสัปดาห์นี้/)).toBeTruthy();
  });
});

describe('PipelineSummary', () => {
  it('shows open value and won this year per currency', () => {
    render(
      <PipelineSummary
        rows={[{ currency: 'THB', openMinor: 4_500_000, wonToDateMinor: 3_000_000, wonCount: 2 }]}
      />,
    );
    expect(screen.getByText('45,000.00 THB')).toBeTruthy();
    expect(screen.getByText('30,000.00 THB')).toBeTruthy();
    expect(screen.getByText('2 ดีล')).toBeTruthy();
  });

  it('says when there is no deal yet', () => {
    render(<PipelineSummary rows={[]} />);
    expect(screen.getByText('ยังไม่มีดีลในไปป์ไลน์')).toBeTruthy();
  });
});

describe('PendingList', () => {
  const content = {
    id: '01938f3e-0000-7000-8000-0000000000c1',
    title: 'Sound bath ลดเครียด',
    format: 'caption',
    channel: 'instagram',
    createdAt: '2026-11-30T03:00:00Z',
    review: { submittedAt: '2026-12-01T03:00:00Z' },
  } as unknown as ContentItem;
  const outreach = {
    id: '01938f3e-0000-7000-8000-0000000000d1',
    channel: 'email',
    createdAt: '2026-11-29T03:00:00Z',
  } as unknown as Outreach;
  const proposal = {
    id: '01938f3e-0000-7000-8000-0000000000e1',
    title: '=HYPERLINK("x") ข้อเสนอ HR',
    totalMinor: 1_605_000,
    currency: 'THB',
    validUntil: '2026-12-31',
    createdAt: '2026-11-28T03:00:00Z',
  } as unknown as Proposal;

  it('links every waiting item to its page in the portal', () => {
    render(
      <PendingList
        tenantId={T}
        brandId={B}
        pending={{ content: [content], outreach: [outreach], proposals: [proposal] }}
        canDecide
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `${PORTAL}/approvals/content/${content.id}`,
      `${PORTAL}/approvals/outreach/${outreach.id}`,
      `${PORTAL}/approvals/proposals/${proposal.id}`,
    ]);
    expect(links[0]?.textContent).toContain('คอนเทนต์');
    expect(links[0]?.textContent).toContain('Sound bath ลดเครียด');
    // An outreach draft without a subject is still named.
    expect(links[1]?.textContent).toContain('ข้อความถึงผู้ติดต่อ (ไม่มีหัวเรื่อง)');
    expect(links[1]?.textContent).toContain('อีเมล');
    expect(links[2]?.textContent).toContain('16,050.00 THB');
    // Text from the API is rendered as text, never as markup.
    expect(links[2]?.textContent).toContain('=HYPERLINK("x") ข้อเสนอ HR');
    expect(screen.queryByText(/ดูได้อย่างเดียว/)).toBeNull();
  });

  it('tells a read-only role it cannot decide', () => {
    render(
      <PendingList
        tenantId={T}
        brandId={B}
        pending={{ content: [content], outreach: [], proposals: [] }}
        canDecide={false}
      />,
    );
    expect(screen.getByText(/บัญชีของคุณดูได้อย่างเดียว/)).toBeTruthy();
  });

  it('says when nothing waits', () => {
    render(
      <PendingList
        tenantId={T}
        brandId={B}
        pending={{ content: [], outreach: [], proposals: [] }}
        canDecide
      />,
    );
    expect(screen.getByText('ไม่มีงานรออนุมัติ')).toBeTruthy();
  });
});

describe('BookingList', () => {
  const booking = {
    id: 'b1',
    status: 'confirmed',
    // 23:30 on 6 Dec in Bangkok is 16:30 UTC: the day shown must be Bangkok's.
    startsAt: '2026-12-06T16:30:00Z',
    endsAt: '2026-12-06T17:30:00Z',
    serviceId: 's1',
    providerId: 'p1',
    areaId: 'a1',
    priceMinor: 350_000,
    currency: 'THB',
  } as Booking;
  const names = {
    service: () => 'Sound bath 60 นาที',
    provider: () => 'ครูเอ',
    area: () => 'สุขุมวิท',
  };

  it('shows when, what, who and where in Bangkok time, without customer data', () => {
    render(<BookingList bookings={[booking]} names={names} empty="ไม่มีการจอง" />);
    const item = screen.getByRole('listitem');
    expect(item.textContent).toContain('6 ธันวาคม');
    expect(item.textContent).toContain('23:30');
    expect(item.textContent).toContain('Sound bath 60 นาที · ครูเอ · สุขุมวิท');
    expect(item.textContent).toContain('3,500.00 THB');
    expect(item.textContent).toContain('ยืนยันแล้ว');
    expect(item.textContent).not.toContain('ลูกค้า');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('adds the actions the user may take', () => {
    render(
      <BookingList
        bookings={[booking]}
        names={names}
        empty="ไม่มีการจอง"
        actions={(row) => <button type="button">ยกเลิก {row.id}</button>}
      />,
    );
    expect(screen.getByRole('button', { name: 'ยกเลิก b1' })).toBeTruthy();
  });

  it('says when there is nothing to show', () => {
    render(<BookingList bookings={[]} names={names} empty="ไม่มีการจองใน 30 วันข้างหน้า" />);
    expect(screen.getByText('ไม่มีการจองใน 30 วันข้างหน้า')).toBeTruthy();
  });
});

describe('SectionCard', () => {
  it('adds a link to the full page when given one', () => {
    render(
      <SectionCard title="ความผิดปกติ" href={`${PORTAL}/reports`} linkLabel="ดูรายงาน">
        <p>เนื้อหา</p>
      </SectionCard>,
    );
    expect(screen.getByRole('heading', { name: 'ความผิดปกติ' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดูรายงาน' }).getAttribute('href')).toBe(
      `${PORTAL}/reports`,
    );
  });

  it('has no link without one', () => {
    render(
      <SectionCard title="การจอง">
        <p>เนื้อหา</p>
      </SectionCard>,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });
});
