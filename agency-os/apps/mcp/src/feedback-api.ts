import { z } from 'zod';

/**
 * The Feedback Loop part of the Agency OS API (ADR 0038), as the MCP server reads it. Questions
 * arrive already de-identified by the API; who recorded them is dropped here, while parsing, as
 * the chat never needs it.
 */

const uuid = z.uuid();
const int = z.int();

export const questionSchema = z
  .object({
    id: uuid,
    channel: z.string(),
    text: z.string(),
    context: z.string().optional(),
    occurredAt: z.string(),
    topicId: uuid.optional(),
  })
  .strip();

export const weeklyGroupsSchema = z.object({
  week: z.object({ start: z.string(), end: z.string() }),
  total: int,
  truncated: z.boolean(),
  groups: z.array(
    z.object({
      key: uuid,
      label: z.string(),
      count: int,
      questionIds: z.array(uuid),
      examples: z.array(z.string()),
      topicIds: z.array(uuid),
      unassigned: int,
      firstAskedAt: z.string(),
      lastAskedAt: z.string(),
    }),
  ),
  topics: z.array(z.object({ id: uuid, name: z.string(), status: z.string() })),
});

export const topicSchema = z
  .object({
    id: uuid,
    name: z.string(),
    notes: z.string().optional(),
    status: z.string(),
    questionCount: int,
    resolvedDocumentId: uuid.optional(),
  })
  .strip();
export const topicsSchema = z.object({ items: z.array(topicSchema) });
export const assignedSchema = topicSchema.extend({ assigned: int });

export const gapDocumentSchema = z
  .object({
    id: uuid,
    topicId: uuid,
    title: z.string(),
    kind: z.string(),
    body: z.string(),
    sourceQuestionIds: z.array(uuid),
    status: z.string(),
    review: z.object({ approvalId: uuid }).strip().optional(),
    decision: z
      .object({ outcome: z.string(), at: z.string(), comment: z.string().optional() })
      .strip()
      .optional(),
    brandDocumentId: uuid.optional(),
    allowedActions: z.array(z.string()),
  })
  .strip();

export type WeeklyGroups = z.output<typeof weeklyGroupsSchema>;
export type GapTopic = z.output<typeof topicSchema>;
export type GapDocument = z.output<typeof gapDocumentSchema>;
export type RecordedQuestion = z.output<typeof questionSchema>;

export interface NewQuestion {
  readonly channel: string;
  readonly text: string;
  readonly context?: string | undefined;
  readonly occurredAt?: string | undefined;
}

export interface GapDocumentFields {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly body?: string | undefined;
  readonly sourceQuestionIds?: readonly string[] | undefined;
}

export type FeedbackSend = <S extends z.ZodType>(
  token: string,
  request: {
    readonly method: 'GET' | 'POST' | 'PATCH';
    readonly path: string;
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
  schema: S,
) => Promise<z.output<S>>;

/** Topics read at once (the API's page maximum): a brand's open gaps fit in one page. */
const PAGE = '100';

export interface FeedbackApi {
  recordQuestion(
    token: string,
    tenantId: string,
    brandId: string,
    question: NewQuestion,
  ): Promise<RecordedQuestion>;
  weeklyGroups(
    token: string,
    tenantId: string,
    brandId: string,
    week: string | undefined,
  ): Promise<WeeklyGroups>;
  gapTopics(token: string, tenantId: string, brandId: string): Promise<readonly GapTopic[]>;
  createGapTopic(
    token: string,
    tenantId: string,
    brandId: string,
    topic: { readonly name: string; readonly questionIds: readonly string[] },
  ): Promise<GapTopic>;
  assignToGapTopic(
    token: string,
    tenantId: string,
    brandId: string,
    topicId: string,
    questionIds: readonly string[],
  ): Promise<GapTopic & { readonly assigned: number }>;
  createGapDocument(
    token: string,
    tenantId: string,
    brandId: string,
    document: GapDocumentFields & { readonly topicId: string },
  ): Promise<GapDocument>;
  updateGapDocument(
    token: string,
    tenantId: string,
    brandId: string,
    documentId: string,
    fields: GapDocumentFields,
  ): Promise<GapDocument>;
  gapDocument(
    token: string,
    tenantId: string,
    brandId: string,
    documentId: string,
  ): Promise<GapDocument>;
  submitGapDocument(
    token: string,
    tenantId: string,
    brandId: string,
    documentId: string,
  ): Promise<GapDocument>;
}

/** Only the fields given: on update a field left out stays as it is. */
const defined = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createFeedbackApi(send: FeedbackSend): FeedbackApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/feedback`;

  return {
    recordQuestion: (token, tenantId, brandId, question) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/questions`, body: defined(question) },
        questionSchema,
      ),

    weeklyGroups: (token, tenantId, brandId, week) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/questions/weekly`,
          query: week === undefined ? {} : { week: z.iso.date().parse(week) },
        },
        weeklyGroupsSchema,
      ),

    async gapTopics(token, tenantId, brandId) {
      const page = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/topics`, query: { limit: PAGE } },
        topicsSchema,
      );
      return page.items;
    },

    createGapTopic: (token, tenantId, brandId, topic) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/topics`,
          body: { name: topic.name, questionIds: [...topic.questionIds] },
        },
        topicSchema,
      ),

    assignToGapTopic: (token, tenantId, brandId, topicId, questionIds) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/topics/${id(topicId)}/questions`,
          body: { questionIds: [...questionIds] },
        },
        assignedSchema,
      ),

    createGapDocument: (token, tenantId, brandId, document) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/documents`, body: defined(document) },
        gapDocumentSchema,
      ),

    updateGapDocument: (token, tenantId, brandId, documentId, fields) =>
      send(
        token,
        {
          method: 'PATCH',
          path: `${base(tenantId, brandId)}/documents/${id(documentId)}`,
          body: defined(fields),
        },
        gapDocumentSchema,
      ),

    gapDocument: (token, tenantId, brandId, documentId) =>
      send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/documents/${id(documentId)}` },
        gapDocumentSchema,
      ),

    submitGapDocument: (token, tenantId, brandId, documentId) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/documents/${id(documentId)}/submit` },
        gapDocumentSchema,
      ),
  };
}
