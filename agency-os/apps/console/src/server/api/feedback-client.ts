import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The Feedback Loop API (ADR 0038) as the console uses it. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

type Query<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  parameters: { query?: infer Q };
}
  ? NonNullable<Q>
  : never;

const F = '/v1/tenants/{tenantId}/brands/{brandId}/feedback' as const;

export type WeeklyGroups = Json<`${typeof F}/questions/weekly`, 'get', 200>;
export type QuestionGroup = WeeklyGroups['groups'][number];
export type GapTopic = Json<`${typeof F}/topics/{topicId}`, 'patch', 200>;
export type TopicStatus = GapTopic['status'];
export type GapDocument = Json<`${typeof F}/documents/{documentId}`, 'patch', 200>;
export type GapDocumentDetails = Json<`${typeof F}/documents/{documentId}`, 'get', 200>;
export type GapDocumentStatus = GapDocument['status'];
export type GapDocumentKind = GapDocument['kind'];
export type Question = GapDocumentDetails['sources'][number];
export type DocumentFilter = Pick<Query<`${typeof F}/documents`, 'get'>, 'status'>;
export type TopicMove = 'dismiss' | 'reopen';
export type DocumentDecision = 'approve' | 'request_changes';

/** Lists show the first page only; the API caps a page at 100 items. */
const PAGE_SIZE = 100;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface FeedbackClient {
  /** The Bangkok week containing `week` (YYYY-MM-DD); this week without it. */
  readonly weeklyGroups: (
    tenantId: string,
    brandId: string,
    week?: string,
  ) => Promise<WeeklyGroups>;
  readonly listTopics: (tenantId: string, brandId: string) => Promise<readonly GapTopic[]>;
  readonly createTopic: (
    tenantId: string,
    brandId: string,
    topic: { readonly name: string; readonly questionIds: readonly string[] },
  ) => Promise<GapTopic>;
  readonly moveTopic: (
    tenantId: string,
    brandId: string,
    topicId: string,
    move: TopicMove,
  ) => Promise<GapTopic>;
  readonly listDocuments: (
    tenantId: string,
    brandId: string,
    filter?: DocumentFilter,
  ) => Promise<readonly GapDocument[]>;
  readonly getDocument: (
    tenantId: string,
    brandId: string,
    documentId: string,
  ) => Promise<GapDocumentDetails>;
  readonly decideDocument: (
    tenantId: string,
    brandId: string,
    documentId: string,
    decision: DocumentDecision,
    comment?: string,
  ) => Promise<GapDocument>;
}

export function createFeedbackClient(client: Client<paths>): FeedbackClient {
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });
  const topic = (tenantId: string, brandId: string, topicId: string) => ({
    params: { path: { tenantId, brandId, topicId } },
  });
  const document = (tenantId: string, brandId: string, documentId: string) => ({
    path: { tenantId, brandId, documentId },
  });

  return {
    async weeklyGroups(tenantId, brandId, week) {
      return unwrap(
        await client.GET(`${F}/questions/weekly`, {
          params: { ...brand(tenantId, brandId), query: week === undefined ? {} : { week } },
        }),
      );
    },
    async listTopics(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${F}/topics`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE } },
        }),
      );
      return page.items;
    },
    async createTopic(tenantId, brandId, input) {
      return unwrap(
        await client.POST(`${F}/topics`, {
          params: brand(tenantId, brandId),
          body: { name: input.name, questionIds: [...input.questionIds] },
        }),
      );
    },
    async moveTopic(tenantId, brandId, topicId, move) {
      const options = topic(tenantId, brandId, topicId);
      return unwrap(
        move === 'dismiss'
          ? await client.POST(`${F}/topics/{topicId}/dismiss`, options)
          : await client.POST(`${F}/topics/{topicId}/reopen`, options),
      );
    },
    async listDocuments(tenantId, brandId, filter = {}) {
      const page = unwrap(
        await client.GET(`${F}/documents`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE, ...filter } },
        }),
      );
      return page.items;
    },
    async getDocument(tenantId, brandId, documentId) {
      return unwrap(
        await client.GET(`${F}/documents/{documentId}`, {
          params: document(tenantId, brandId, documentId),
        }),
      );
    },
    async decideDocument(tenantId, brandId, documentId, decision, comment) {
      const params = document(tenantId, brandId, documentId);
      return unwrap(
        decision === 'approve'
          ? await client.POST(`${F}/documents/{documentId}/approve`, {
              params,
              body: comment === undefined ? {} : { comment },
            })
          : await client.POST(`${F}/documents/{documentId}/request-changes`, {
              params,
              body: { comment: comment ?? '' },
            }),
      );
    },
  };
}
