import { ok, type AppError } from '@agency-os/kernel';
import type {
  FeedbackPort,
  GapDocumentDto,
  GapTopicDto,
  QuestionDto,
  WeeklyGroupsDto,
} from '../src/ports.js';

export const FEEDBACK_BRAND = '00000000-0000-7000-8000-0000000000b1';
export const QUESTION_1 = '01938f3e-0000-7000-8000-00000000f001';
export const QUESTION_2 = '01938f3e-0000-7000-8000-00000000f002';
export const TOPIC_1 = '01938f3e-0000-7000-8000-00000000f0a1';
export const GAP_DOCUMENT_1 = '01938f3e-0000-7000-8000-00000000f0d1';
const USER = { type: 'user' as const, id: '00000000-0000-7000-8000-0000000000a1' };

/** A question just recorded: not in a topic yet. */
const recordedQuestion: QuestionDto = {
  id: QUESTION_1,
  channel: 'line',
  text: 'มีที่จอดรถไหมคะ โทร [redacted-phone]',
  redactedItems: 1,
  occurredAt: '2026-12-01T03:00:00.000Z',
  recordedBy: USER,
};

export const questionDto = (overrides: Partial<QuestionDto> = {}): QuestionDto => ({
  ...recordedQuestion,
  topicId: TOPIC_1,
  ...overrides,
});

export const topicDto = (overrides: Partial<GapTopicDto> = {}): GapTopicDto => ({
  id: TOPIC_1,
  brandId: FEEDBACK_BRAND,
  name: 'ที่จอดรถ',
  status: 'open',
  questionCount: 2,
  allowedActions: ['dismiss'],
  createdBy: USER,
  createdAt: '2026-12-02T03:00:00.000Z',
  updatedAt: '2026-12-02T03:00:00.000Z',
  ...overrides,
});

export const gapDocumentDto = (overrides: Partial<GapDocumentDto> = {}): GapDocumentDto => ({
  id: GAP_DOCUMENT_1,
  brandId: FEEDBACK_BRAND,
  topicId: TOPIC_1,
  title: 'ที่จอดรถ',
  kind: 'faq',
  body: '## จอดรถได้ที่ไหน\n\nชั้น B1',
  sourceQuestionIds: [QUESTION_1, QUESTION_2],
  status: 'draft',
  allowedActions: ['submit', 'discard'],
  createdBy: USER,
  createdAt: '2026-12-02T03:00:00.000Z',
  updatedAt: '2026-12-02T03:00:00.000Z',
  ...overrides,
});

export const weeklyGroupsDto = (): WeeklyGroupsDto => ({
  week: { start: '2026-11-30', end: '2026-12-06' },
  total: 2,
  truncated: false,
  groups: [
    {
      key: QUESTION_1,
      label: 'มีที่จอดรถไหมคะ',
      count: 2,
      questionIds: [QUESTION_1, QUESTION_2],
      examples: ['มีที่จอดรถไหมคะ', 'มีที่จอดรถมั้ย'],
      topicIds: [TOPIC_1],
      unassigned: 0,
      firstAskedAt: '2026-12-01T03:00:00.000Z',
      lastAskedAt: '2026-12-02T03:00:00.000Z',
    },
  ],
  topics: [{ id: TOPIC_1, name: 'ที่จอดรถ', status: 'open' }],
});

interface FeedbackCall {
  method: keyof FeedbackPort;
  args: unknown[];
}

/** A scripted feedback port that records its calls; `next` fails the next call once. */
export function fakeFeedback(): FeedbackPort & {
  calls: FeedbackCall[];
  next: { ok: false; error: AppError } | undefined;
} {
  const port = {
    calls: [] as FeedbackCall[],
    next: undefined as { ok: false; error: AppError } | undefined,
  };
  const answer = <T>(method: keyof FeedbackPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: FeedbackPort = {
    recordQuestion: (...args) => answer('recordQuestion', args, recordedQuestion),
    weeklyGroups: (...args) => answer('weeklyGroups', args, weeklyGroupsDto()),
    listTopics: (...args) =>
      answer('listTopics', args, { items: [topicDto()], nextBefore: TOPIC_1 }),
    createTopic: (...args) => answer('createTopic', args, topicDto()),
    getTopic: (...args) =>
      answer('getTopic', args, {
        ...topicDto({ status: 'drafting', allowedActions: [] }),
        questions: [questionDto()],
        documents: [gapDocumentDto()],
      }),
    updateTopic: (...args) => answer('updateTopic', args, topicDto({ name: 'การจอดรถ' })),
    assignQuestions: (...args) => answer('assignQuestions', args, { ...topicDto(), assigned: 2 }),
    moveTopic: (...args) =>
      answer('moveTopic', args, topicDto({ status: 'dismissed', allowedActions: ['reopen'] })),
    listDocuments: (...args) =>
      answer('listDocuments', args, { items: [gapDocumentDto()], nextBefore: GAP_DOCUMENT_1 }),
    createDocument: (...args) => answer('createDocument', args, gapDocumentDto()),
    getDocument: (...args) =>
      answer('getDocument', args, {
        ...gapDocumentDto({ status: 'in_review', allowedActions: ['approve', 'request_changes'] }),
        topic: { id: TOPIC_1, name: 'ที่จอดรถ', status: 'in_review' as const },
        sources: [questionDto(), questionDto({ id: QUESTION_2, text: 'มีที่จอดรถมั้ย' })],
      }),
    updateDocument: (...args) => answer('updateDocument', args, gapDocumentDto({ body: 'ใหม่' })),
    submitDocument: (...args) =>
      answer('submitDocument', args, gapDocumentDto({ status: 'in_review', allowedActions: [] })),
    discardDocument: (...args) =>
      answer('discardDocument', args, gapDocumentDto({ status: 'discarded', allowedActions: [] })),
    decideDocument: (...args) =>
      answer(
        'decideDocument',
        args,
        gapDocumentDto({
          status: 'approved',
          brandDocumentId: '01938f3e-0000-7000-8000-00000000fbd1',
          allowedActions: [],
        }),
      ),
  };
  return Object.assign(port, methods);
}
