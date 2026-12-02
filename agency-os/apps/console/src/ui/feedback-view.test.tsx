// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type { Approval } from '../server/api/client';
import type {
  GapDocument,
  GapDocumentDetails,
  GapTopic,
  WeeklyGroups,
} from '../server/api/feedback-client';
import { moduleDecisionHref } from './approval-links';
import {
  GapDocumentList,
  GapDocumentPreview,
  SourceQuestions,
  TopicBoard,
  WeeklyGroupList,
} from './feedback-view';
import {
  gapDocumentStatusLabel,
  questionChannelLabel,
  TOPIC_COLUMNS,
  topicStatusLabel,
} from './feedback-labels';

afterEach(cleanup);

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const Q1 = '01938f3e-0000-7000-8000-0000000000f1';
const Q2 = '01938f3e-0000-7000-8000-0000000000f2';
const TOPIC = '01938f3e-0000-7000-8000-0000000000a1';
const DOC = '01938f3e-0000-7000-8000-0000000000d1';
const AT = '2026-12-01T03:00:00.000Z';
const USER = { type: 'user' as const, id: '01938f3e-0000-7000-8000-0000000000e1' };
const noop = vi.fn((state: FormState) => Promise.resolve(state));

const group = (overrides: Partial<WeeklyGroups['groups'][number]> = {}) => ({
  key: Q1,
  label: 'มีที่จอดรถไหมคะ',
  count: 2,
  questionIds: [Q1, Q2],
  examples: ['มีที่จอดรถไหมคะ', 'มีที่จอดรถมั้ย'],
  topicIds: [],
  unassigned: 2,
  firstAskedAt: AT,
  lastAskedAt: AT,
  ...overrides,
});

const week = (overrides: Partial<WeeklyGroups> = {}): WeeklyGroups => ({
  week: { start: '2026-11-30', end: '2026-12-06' },
  total: 2,
  truncated: false,
  groups: [group()],
  topics: [],
  ...overrides,
});

const topic = (overrides: Partial<GapTopic> = {}): GapTopic => ({
  id: TOPIC,
  brandId: B,
  name: 'ที่จอดรถ',
  status: 'open',
  questionCount: 2,
  allowedActions: ['dismiss'],
  createdBy: USER,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

const gapDocument = (overrides: Partial<GapDocument> = {}): GapDocument => ({
  id: DOC,
  brandId: B,
  topicId: TOPIC,
  title: 'ที่จอดรถ',
  kind: 'faq',
  body: '## จอดรถได้ที่ไหน\n\n<script>alert(1)</script> ชั้น B1',
  sourceQuestionIds: [Q1, Q2],
  status: 'in_review',
  allowedActions: ['approve', 'request_changes'],
  createdBy: USER,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

describe('WeeklyGroupList', () => {
  it('shows each group with its count and examples, and a form to name a new topic', () => {
    render(<WeeklyGroupList week={week()} nameAction={noop} />);
    expect(screen.getByText('ถูกถาม 2 ครั้ง')).toBeTruthy();
    expect(screen.getAllByText('มีที่จอดรถมั้ย')).toHaveLength(1);
    const form = screen.getByRole('form', { name: 'ตั้งเป็นเรื่องที่เอกสารยังขาด' });
    expect(within(form).getByLabelText<HTMLInputElement>('ชื่อเรื่องที่เอกสารยังขาด').value).toBe(
      'มีที่จอดรถไหมคะ',
    );
    const hidden = form.querySelectorAll<HTMLInputElement>('input[name="questionId"]');
    expect(Array.from(hidden, (input) => input.value)).toEqual([Q1, Q2]);
  });

  it('names the topics of assigned groups and leaves merging partly assigned ones to the chat', () => {
    render(
      <WeeklyGroupList
        week={week({
          groups: [
            group({ topicIds: [TOPIC], unassigned: 0 }),
            group({ key: Q2, topicIds: [TOPIC, Q2], unassigned: 1 }),
          ],
          topics: [{ id: TOPIC, name: 'ที่จอดรถ', status: 'open' }],
          truncated: true,
        })}
        nameAction={noop}
      />,
    );
    expect(screen.getAllByText('เรื่อง: ที่จอดรถ')).toHaveLength(2);
    expect(screen.getByText(`เรื่อง: ${Q2}`)).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.getByText(/review_knowledge_gaps/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('2 คำถามแรก');
  });

  it('says when the week has no unanswered questions', () => {
    render(<WeeklyGroupList week={week({ groups: [], total: 0 })} nameAction={noop} />);
    expect(screen.getByText('สัปดาห์นี้ยังไม่มีคำถามที่ตอบไม่ได้')).toBeTruthy();
  });
});

describe('TopicBoard', () => {
  it('puts each topic in its status column with the moves it allows', () => {
    const moveAction = vi.fn(() => noop);
    render(
      <TopicBoard
        topics={[
          topic({ notes: 'ถามบ่อยช่วงเสาร์อาทิตย์' }),
          topic({
            id: Q1,
            name: 'คนท้อง',
            status: 'dismissed',
            allowedActions: ['reopen'],
            questionCount: 1,
          }),
          topic({ id: Q2, name: 'ราคา', status: 'resolved', allowedActions: [] }),
        ]}
        moveAction={moveAction}
      />,
    );
    const open = screen.getByRole('region', { name: topicStatusLabel('open') });
    expect(within(open).getByText('ที่จอดรถ')).toBeTruthy();
    expect(within(open).getByText('ถามบ่อยช่วงเสาร์อาทิตย์')).toBeTruthy();
    expect(within(open).getByRole('button', { name: 'ปิดเรื่อง' })).toBeTruthy();
    const dismissed = screen.getByRole('region', { name: topicStatusLabel('dismissed') });
    expect(within(dismissed).getByRole('button', { name: 'เปิดอีกครั้ง' })).toBeTruthy();
    expect(within(dismissed).getByText('1 คำถาม')).toBeTruthy();
    expect(moveAction.mock.calls).toEqual([
      [TOPIC, 'dismiss'],
      [Q1, 'reopen'],
    ]);
    expect(screen.getAllByRole('region')).toHaveLength(TOPIC_COLUMNS.length);
  });

  it('explains an empty board', () => {
    render(<TopicBoard topics={[]} moveAction={() => noop} />);
    expect(screen.getByText(/ยังไม่มีเรื่องที่เอกสารขาด/)).toBeTruthy();
  });
});

describe('gap documents', () => {
  it('lists drafts with their status and a link to review them', () => {
    render(<GapDocumentList documents={[gapDocument()]} documentHref={(id) => `/d/${id}`} />);
    expect(screen.getByRole('link', { name: 'ที่จอดรถ' }).getAttribute('href')).toBe(`/d/${DOC}`);
    expect(screen.getByText(gapDocumentStatusLabel('in_review'))).toBeTruthy();
    expect(screen.getByText(/อ้างอิง 2 คำถาม/)).toBeTruthy();
  });

  it('explains an empty list', () => {
    render(<GapDocumentList documents={[]} documentHref={(id) => id} />);
    expect(screen.getByText('ยังไม่มีเอกสารที่รอตรวจ')).toBeTruthy();
  });

  it('shows a draft as text, so markup in it never runs', () => {
    const details: GapDocumentDetails = {
      ...gapDocument(),
      topic: { id: TOPIC, name: 'ที่จอดรถ', status: 'in_review' },
      sources: [],
    };
    const { container } = render(<GapDocumentPreview document={details} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre')?.textContent).toContain('<script>alert(1)</script>');
    expect(screen.getByText('เรื่อง: ที่จอดรถ')).toBeTruthy();
  });

  it('lists the cited questions with their channel and context', () => {
    render(
      <SourceQuestions
        questions={[
          {
            id: Q1,
            channel: 'line',
            text: 'มีที่จอดรถไหมคะ',
            context: 'ค้นแล้วไม่เจอ',
            redactedItems: 0,
            occurredAt: AT,
            recordedBy: USER,
          },
          {
            id: Q2,
            channel: 'claude_chat',
            text: 'จอดรถได้ไหม',
            redactedItems: 0,
            occurredAt: AT,
            recordedBy: USER,
          },
        ]}
      />,
    );
    expect(screen.getByText(/LINE OA · .* · ค้นแล้วไม่เจอ/)).toBeTruthy();
    expect(screen.getByText(/แชต Claude/)).toBeTruthy();
  });

  it('explains a draft without cited questions', () => {
    render(<SourceQuestions questions={[]} />);
    expect(screen.getByText('ไม่มีคำถามอ้างอิง')).toBeTruthy();
  });
});

describe('feedback labels and links', () => {
  it('names statuses and channels in Thai and shows unknown values as they are', () => {
    expect(topicStatusLabel('resolved')).toBe('เข้า Brand Brain แล้ว');
    expect(gapDocumentStatusLabel('changes_requested')).toBe('ขอให้แก้ไข');
    expect(questionChannelLabel('web')).toBe('เว็บไซต์');
    expect(questionChannelLabel('fax')).toBe('fax');
  });

  it('sends a gap document approval from the queue to the draft page', () => {
    const approval = {
      id: '01938f3e-0000-7000-8000-0000000000aa',
      kind: 'feedback.gap_document',
      subject: { type: 'gap_document', id: DOC },
      payload: { brandId: B },
    } as unknown as Approval;
    expect(moduleDecisionHref(T, approval)).toBe(`/t/${T}/brands/${B}/feedback/documents/${DOC}`);
    expect(
      moduleDecisionHref(T, { ...approval, subject: { type: 'gap_document', id: '../x' } }),
    ).toBeUndefined();
  });
});
