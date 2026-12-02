// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type {
  Account,
  Contact,
  Deal,
  Forecast,
  Outreach,
  PipelineSettings,
  Proposal,
} from '../server/api/pipeline-client';
import type { Approval } from '../server/api/client';
import { moduleDecisionHref } from './approval-links';
import { formatDate, formatMoney, formatMonth } from './format';
import {
  AccountForm,
  AccountReviewForm,
  ContactForm,
  DealForm,
  IcpForm,
  OutcomeForm,
  StageForm,
} from './forms/pipeline-forms';
import {
  accountStatusLabel,
  channelLabel,
  lostReasonLabel,
  reviewStatusLabel,
  reviewTone,
  sizeBandLabel,
  sourceLabel,
  stageLabel,
} from './pipeline-labels';
import {
  AccountDetails,
  AccountTable,
  ContactList,
  DealBoard,
  DealSummary,
  ForecastTable,
  OutreachDetail,
  ProposalDetail,
  ReviewQueue,
  totalsByCurrency,
} from './pipeline-view';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

/** A copy without the given optional fields (exact optional types refuse `undefined`). */
function without<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const dropped: readonly PropertyKey[] = keys;
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !dropped.includes(key)),
  ) as Omit<T, K>;
}

const AT = '2026-12-02T03:00:00.000Z';
const ID = '01938f3e-0000-7000-8000-000000000001';

const deal = (overrides: Partial<Deal> = {}): Deal => ({
  id: ID,
  accountId: 'acc-1',
  title: 'Workshop Q1',
  valueMinor: 1_200_000,
  currency: 'THB',
  stage: 'lead',
  stageChangedAt: AT,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

const account: Account = {
  id: 'acc-1',
  name: 'Siam Tech',
  website: 'https://siamtech.example/',
  industry: 'Technology',
  sizeBand: '201_500',
  region: 'Bangkok',
  fitScore: 82,
  fitReason: 'มีโปรแกรม wellbeing',
  status: 'engaged',
  source: 'linkedin_manual',
  sourceNote: 'ค้นเอง',
  createdAt: AT,
  updatedAt: AT,
};

const contact = (overrides: Partial<Contact> = {}): Contact => ({
  id: 'c-1',
  accountId: 'acc-1',
  fullName: 'คุณสมหญิง',
  role: 'HR Director',
  email: 'somying@siamtech.example',
  source: 'event',
  optedOut: false,
  createdAt: AT,
  ...overrides,
});

const outreach = (overrides: Partial<Outreach> = {}): Outreach => ({
  id: 'o-1',
  accountId: 'acc-1',
  contactId: 'c-1',
  channel: 'email',
  subject: 'Sound bath สำหรับทีม',
  body: 'เรียน คุณสมหญิง\nบรรทัดสอง',
  status: 'pending_approval',
  createdBy: { type: 'user', id: 'u' },
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

const proposal: Proposal = {
  id: 'p-1',
  dealId: ID,
  title: 'ข้อเสนอ workshop',
  currency: 'THB',
  lines: [
    { description: 'Workshop', quantity: 2, unitPriceMinor: 2_500_000, lineTotalMinor: 5_000_000 },
  ],
  subtotalMinor: 5_000_000,
  discountMinor: 100_000,
  vatRateBp: 700,
  vatMinor: 343_000,
  totalMinor: 5_243_000,
  validUntil: '2026-12-31',
  bodyMarkdown: '# ข้อเสนอ\n<script>alert(1)</script>',
  status: 'approved',
  decidedAt: AT,
  decisionNote: 'ok',
  sentAt: AT,
  createdBy: { type: 'user', id: 'u' },
  createdAt: AT,
  updatedAt: AT,
};

describe('format and labels', () => {
  it('formats money from minor units without adding currencies together', () => {
    expect(formatMoney(4_500_050, 'THB')).toBe('45,000.50 THB');
    expect(
      totalsByCurrency([
        deal(),
        deal({ valueMinor: 1 }),
        deal({ currency: 'USD', valueMinor: 100 }),
      ]),
    ).toBe('12,000.01 THB + 1.00 USD');
    expect(totalsByCurrency([])).toBe('-');
  });

  it('formats dates and months in Thai and passes malformed ones through', () => {
    expect(formatDate('2026-12-31')).toContain('2569');
    expect(formatDate(undefined)).toBe('-');
    expect(formatDate('soon')).toBe('soon');
    expect(formatMonth('2027-01')).toContain('2570');
    expect(formatMonth('later')).toBe('later');
  });

  it('names every enum in Thai and shows unknown values as they are', () => {
    expect(stageLabel('proposal_sent')).toBe('ส่งข้อเสนอแล้ว');
    expect(lostReasonLabel('no_budget')).toBe('ไม่มีงบประมาณ');
    expect(accountStatusLabel('customer')).toBe('ลูกค้า');
    expect(sourceLabel('linkedin_manual')).toContain('ไม่ scrape');
    expect(sizeBandLabel('5001_plus')).toBe('มากกว่า 5,000 คน');
    expect(channelLabel('phone_script')).toBe('สคริปต์โทรศัพท์');
    expect(reviewStatusLabel('accepted')).toBe('ลูกค้าตอบรับ');
    expect(stageLabel('future_stage')).toBe('future_stage');
    expect(['pending_approval', 'approved', 'sent', 'rejected', 'draft'].map(reviewTone)).toEqual([
      'warning',
      'info',
      'success',
      'danger',
      'neutral',
    ]);
  });

  it('links pipeline approvals to their page and nothing else', () => {
    const approval = (kind: string, payload: Record<string, unknown>): Approval => ({
      id: ID,
      kind,
      subject: { type: 'x', id: 'y' },
      status: 'pending',
      requestedBy: { type: 'user', id: 'u' },
      payload,
      createdAt: AT,
    });
    expect(
      moduleDecisionHref('t', approval('pipeline.outreach', { brandId: ID, outreachDraftId: ID })),
    ).toBe(`/t/t/brands/${ID}/pipeline/outreach/${ID}`);
    expect(
      moduleDecisionHref('t', approval('pipeline.proposal', { brandId: ID, proposalId: ID })),
    ).toBe(`/t/t/brands/${ID}/pipeline/proposals/${ID}`);
    expect(
      moduleDecisionHref('t', approval('pipeline.proposal', { brandId: ID, proposalId: '../x' })),
    ).toBeUndefined();
    expect(moduleDecisionHref('t', approval('pipeline.outreach', { brandId: ID }))).toBeUndefined();
    expect(moduleDecisionHref('t', approval('content.publish', { brandId: ID }))).toBeUndefined();
    expect(moduleDecisionHref('t', approval('pipeline.outreach', {}))).toBeUndefined();
  });
});

describe('views', () => {
  it('groups deals by stage with counts and totals', () => {
    render(
      <DealBoard
        deals={[
          deal(),
          deal({ id: 'd2', stage: 'won', valueMinor: 300, expectedCloseDate: '2027-01-15' }),
        ]}
        accountNames={new Map([['acc-1', 'Siam Tech']])}
        dealHref={(id) => `/deals/${id}`}
      />,
    );
    const lead = screen.getByRole('heading', { name: /ลีด/ }).closest('section');
    expect(lead?.textContent).toContain('12,000.00 THB');
    expect(lead?.textContent).toContain('Siam Tech');
    const won = screen.getByRole('heading', { name: /ปิดการขายได้/ }).closest('section');
    expect(won?.textContent).toContain('3.00 THB');
    expect(won?.textContent).toContain('ปิด');
    expect(screen.getAllByRole('link', { name: 'Workshop Q1' })[0]?.getAttribute('href')).toBe(
      `/deals/${ID}`,
    );
  });

  it('shows an empty board, forecast and queue with guidance', () => {
    render(
      <>
        <DealBoard deals={[]} accountNames={new Map()} dealHref={() => '#'} />
        <ForecastTable forecast={{ asOf: '2026-12-02', currencies: [] }} />
        <ReviewQueue
          outreach={[]}
          proposals={[]}
          outreachHref={() => '#'}
          proposalHref={() => '#'}
        />
        <AccountTable accounts={[]} accountHref={() => '#'} />
        <ContactList contacts={[]} />
      </>,
    );
    expect(screen.getByText(/^ยังไม่มีดีล เพิ่มองค์กร/)).toBeTruthy();
    expect(screen.getByText(/ยังไม่มีดีลที่เปิดอยู่/)).toBeTruthy();
    expect(screen.getByText(/ไม่มีข้อความหรือข้อเสนอที่รออนุมัติ/)).toBeTruthy();
    expect(screen.getByText('ยังไม่มีองค์กร')).toBeTruthy();
    expect(screen.getByText('ยังไม่มีผู้ติดต่อ')).toBeTruthy();
  });

  it('shows the forecast per month, unscheduled and in total', () => {
    const forecast: Forecast = {
      asOf: '2026-12-02',
      currencies: [
        {
          currency: 'THB',
          months: [
            { month: '2027-01', weightedMinor: 600_000, openMinor: 1_200_000, dealCount: 1 },
          ],
          unscheduled: { weightedMinor: 100, openMinor: 1_000, dealCount: 1 },
          weightedTotalMinor: 600_100,
          openTotalMinor: 1_201_000,
          wonToDateMinor: 500_000,
          wonCount: 2,
        },
      ],
    };
    render(<ForecastTable forecast={forecast} />);
    const table = screen.getByRole('table');
    expect(table.textContent).toContain('6,000.00 THB');
    expect(table.textContent).toContain('ยังไม่กำหนดวัน');
    expect(table.textContent).toContain('6,001.00 THB');
    expect(table.textContent).toContain('5,000.00 THB (2 ดีล)');
  });

  it('lists pending outreach and proposals with links', () => {
    render(
      <ReviewQueue
        outreach={[outreach(), without(outreach({ id: 'o-2', channel: 'linkedin' }), 'subject')]}
        proposals={[proposal]}
        outreachHref={(id) => `/o/${id}`}
        proposalHref={(id) => `/p/${id}`}
      />,
    );
    expect(
      screen.getByRole('link', { name: 'ข้อความอีเมล: Sound bath สำหรับทีม' }).getAttribute('href'),
    ).toBe('/o/o-1');
    expect(screen.getByRole('link', { name: 'ข้อความLinkedIn' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ข้อเสนอ: ข้อเสนอ workshop' }).getAttribute('href')).toBe(
      '/p/p-1',
    );
  });

  it('shows accounts and their details, with or without optional fields', () => {
    render(
      <>
        <AccountTable
          accounts={[
            account,
            { ...without(account, 'industry', 'sizeBand', 'fitScore'), id: 'acc-2', name: 'Bare' },
          ]}
          accountHref={(id) => `/a/${id}`}
        />
        <AccountDetails account={account} />
        <AccountDetails
          account={without(
            account,
            'website',
            'industry',
            'sizeBand',
            'region',
            'fitScore',
            'fitReason',
            'sourceNote',
          )}
        />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Siam Tech' }).getAttribute('href')).toBe('/a/acc-1');
    expect(screen.getByText('Technology · 201–500 คน')).toBeTruthy();
    expect(screen.getByText('82/100')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'https://siamtech.example/' }).getAttribute('rel'),
    ).toBe('noopener noreferrer');
  });

  it('marks opted-out contacts and offers the opt-out to the others', () => {
    render(
      <ContactList
        contacts={[
          contact(),
          without(
            contact({
              id: 'c-2',
              fullName: 'คุณบี',
              optedOut: true,
              optedOutAt: AT,
              sourceNote: 'งาน',
            }),
            'role',
            'email',
          ),
        ]}
        optOut={(c) => <button type="button">opt-out {c.id}</button>}
      />,
    );
    expect(screen.getByRole('button', { name: 'opt-out c-1' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'opt-out c-2' })).toBeNull();
    expect(screen.getByText(/ขอเลิกรับการติดต่อแล้ว/)).toBeTruthy();
    expect(screen.getByText('ไม่มีอีเมลหรือเบอร์โทร')).toBeTruthy();
  });

  it('summarises a deal, including why it was lost', () => {
    render(
      <DealSummary
        deal={deal({
          stage: 'lost',
          lostReason: 'timing',
          lostNote: 'ปีหน้า',
          offerName: 'Corporate workshop',
          offerText: 'รายละเอียด',
        })}
        accountName="Siam Tech"
      />,
    );
    expect(screen.getByText(/ยังไม่ถึงเวลา — ปีหน้า/)).toBeTruthy();
    expect(screen.getByText('Corporate workshop')).toBeTruthy();
  });

  it('shows a draft with its contact, keeping line breaks', () => {
    render(<OutreachDetail draft={outreach()} contact={contact({ optedOut: true })} />);
    expect(screen.getByText('เรื่อง: Sound bath สำหรับทีม')).toBeTruthy();
    expect(screen.getByText(/บรรทัดสอง/).textContent).toContain('\n');
    expect(screen.getByText(/อีเมล ถึง คุณสมหญิง \(HR Director\)/)).toBeTruthy();
    expect(screen.getAllByText('ขอเลิกรับการติดต่อแล้ว')).toHaveLength(1);
    cleanup();
    render(<OutreachDetail draft={without(outreach(), 'subject')} contact={undefined} />);
    expect(screen.queryByText(/เรื่อง:/)).toBeNull();
  });

  it('shows proposal lines and totals, and the Markdown as text, never as HTML', () => {
    const { container } = render(<ProposalDetail proposal={proposal} />);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('-1,000.00 THB')).toBeTruthy();
    expect(table.getByText('ภาษีมูลค่าเพิ่ม 7.00%')).toBeTruthy();
    expect(table.getByText('52,430.00 THB')).toBeTruthy();
    expect(container.querySelector('script')).toBeNull();
    // The Markdown's literal tag is shown as text.
    expect(screen.getByText((text) => text.includes('<script>'))).toBeTruthy();
    expect(screen.getByText(/ส่งแล้ว/)).toBeTruthy();
  });
});

type Seen = Record<string, FormDataEntryValue | FormDataEntryValue[]>;

function actionReturning(state: FormState) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    const entries: Seen = {};
    for (const key of new Set(form.keys())) {
      const values = form.getAll(key);
      entries[key] = values.length > 1 ? values : (values[0] ?? '');
    }
    seen.push(entries);
    return Promise.resolve(state);
  });
  return { action, seen };
}

const SUCCESS: FormState = { status: 'success', message: 'บันทึกแล้ว' };

describe('pipeline forms', () => {
  it('submits a new account with its source', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<AccountForm action={action} />);
    await user.type(screen.getByLabelText('ชื่อองค์กร'), 'Siam Tech');
    await user.selectOptions(screen.getByLabelText('ขนาดองค์กร'), '201_500');
    await user.selectOptions(screen.getByLabelText('แหล่งที่มาของข้อมูล'), 'public_website');
    await user.click(screen.getByRole('button', { name: 'เพิ่มองค์กร' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen[0]).toMatchObject({
      name: 'Siam Tech',
      sizeBand: '201_500',
      source: 'public_website',
    });
  });

  it('shows field errors next to their fields', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { source: 'กรุณาเลือกแหล่งที่มาของข้อมูล', sizeBand: 'กรุณาเลือกขนาดองค์กร' },
    });
    render(<AccountForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'เพิ่มองค์กร' }));
    expect(await screen.findByText('กรุณาเลือกแหล่งที่มาของข้อมูล')).toBeTruthy();
    expect(screen.getByLabelText('แหล่งที่มาของข้อมูล').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the account review values after saving', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<AccountReviewForm action={action} account={account} />);
    expect(screen.getByLabelText<HTMLInputElement>('คะแนนความเหมาะสม (0–100)').value).toBe('82');
    await user.selectOptions(screen.getByLabelText('สถานะ'), 'customer');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ status: 'customer', fitScore: '82' });
    cleanup();
    render(
      <AccountReviewForm action={action} account={without(account, 'fitScore', 'fitReason')} />,
    );
    expect(screen.getByLabelText<HTMLInputElement>('คะแนนความเหมาะสม (0–100)').value).toBe('');
  });

  it('submits a contact and a deal', async () => {
    const user = userEvent.setup();
    const contactAction = actionReturning(SUCCESS);
    render(<ContactForm action={contactAction.action} />);
    await user.type(screen.getByLabelText('ชื่อ'), 'คุณสมหญิง');
    await user.type(screen.getByLabelText('อีเมลที่ทำงาน (ถ้ามี)'), 'a@b.example');
    await user.selectOptions(screen.getByLabelText('แหล่งที่มาของข้อมูล'), 'event');
    await user.click(screen.getByRole('button', { name: 'เพิ่มผู้ติดต่อ' }));
    await screen.findByRole('status');
    expect(contactAction.seen[0]).toMatchObject({
      fullName: 'คุณสมหญิง',
      email: 'a@b.example',
      source: 'event',
    });
    cleanup();
    const dealAction = actionReturning(SUCCESS);
    render(<DealForm action={dealAction.action} />);
    await user.type(screen.getByLabelText('ชื่อดีล'), 'Workshop');
    await user.type(screen.getByLabelText('มูลค่า (บาท)'), '45000');
    await user.click(screen.getByRole('button', { name: 'เปิดดีล' }));
    await screen.findByRole('status');
    expect(dealAction.seen[0]).toMatchObject({ title: 'Workshop', value: '45000' });
  });

  it('offers only the moves the stage machine allows, and none for a closed deal', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<StageForm action={action} stage="contacted" />);
    const options = within(screen.getByLabelText('ย้ายไปขั้น')).getAllByRole('option');
    expect(options.map((option) => option.getAttribute('value'))).toEqual([
      'proposal_sent',
      'lead',
      'lost',
    ]);
    await user.selectOptions(screen.getByLabelText('ย้ายไปขั้น'), 'lost');
    await user.selectOptions(screen.getByLabelText('เหตุผลถ้าไม่สำเร็จ'), 'no_budget');
    await user.click(screen.getByRole('button', { name: 'ย้ายขั้น' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ stage: 'lost', lostReason: 'no_budget' });
    cleanup();
    render(<StageForm action={action} stage="won" />);
    expect(screen.getByText('ดีลนี้ปิดแล้ว เปลี่ยนขั้นไม่ได้')).toBeTruthy();
  });

  it('prefills the ICP and submits lists, bands and probabilities', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { stageProbabilities: 'โอกาสปิดการขายต้องไม่ลดลง' },
    });
    const settings: PipelineSettings = {
      configured: true,
      icp: {
        industries: ['Technology', 'Banking'],
        sizeBands: ['201_500'],
        regions: [],
        roles: ['HR'],
        notes: 'n',
      },
      stageProbabilities: { lead: 10, contacted: 20, proposal_sent: 50, negotiating: 70 },
    };
    render(<IcpForm action={action} settings={settings} />);
    expect(screen.getByLabelText<HTMLTextAreaElement>('อุตสาหกรรมเป้าหมาย').value).toBe(
      'Technology\nBanking',
    );
    await user.click(screen.getByLabelText('1,001–5,000 คน'));
    await user.click(screen.getByRole('button', { name: 'บันทึก ICP' }));
    expect(await screen.findByText('โอกาสปิดการขายต้องไม่ลดลง')).toBeTruthy();
    expect(seen[0]).toMatchObject({
      industries: 'Technology\nBanking',
      sizeBands: ['201_500', '1001_5000'],
      roles: 'HR',
      probability_proposal_sent: '50',
    });
    // An error keeps what was typed.
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('1,001–5,000 คน').checked).toBe(true);
    });
  });

  it('records the client’s answer from the clicked button', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<OutcomeForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'ลูกค้าปฏิเสธ' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ outcome: 'declined' });
  });
});
