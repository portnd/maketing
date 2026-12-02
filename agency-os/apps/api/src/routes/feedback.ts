import {
  DOCUMENT_ACTIONS,
  GAP_DOCUMENT_KINDS,
  GAP_DOCUMENT_STATUSES,
  MAX_ASSIGN_QUESTIONS,
  MAX_CONTEXT_CHARS,
  MAX_DECISION_COMMENT_CHARS,
  MAX_DOCUMENT_BODY_CHARS,
  MAX_DOCUMENT_TITLE_CHARS,
  MAX_LIST_LIMIT,
  MAX_QUESTION_CHARS,
  MAX_SOURCE_QUESTIONS,
  MAX_TOPIC_NAME_CHARS,
  MAX_TOPIC_NOTES_CHARS,
  QUESTION_CHANNELS,
  TOPIC_STATUSES,
} from '@agency-os/feedback';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { decodeIdCursor, encodeIdCursor } from '../http/cursor.js';
import type { FeedbackPort } from '../ports.js';

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const topicParams = brandParams.extend({ topicId: z.uuid() });
const documentParams = brandParams.extend({ documentId: z.uuid() });

const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const isoTime = z.iso.datetime({ offset: true });
const topicStatus = z.enum(TOPIC_STATUSES);

/**
 * Bodies are capped a little above the module's limits (which count code points after
 * normalisation), so the module gives the precise refusal and oversized payloads stop here.
 */
const questionIds = z.array(z.uuid()).min(1).max(MAX_ASSIGN_QUESTIONS);
const documentFields = {
  title: z.string().max(MAX_DOCUMENT_TITLE_CHARS * 2),
  kind: z.enum(GAP_DOCUMENT_KINDS),
  body: z.string().max(MAX_DOCUMENT_BODY_CHARS * 2),
  sourceQuestionIds: z.array(z.uuid()).min(1).max(MAX_SOURCE_QUESTIONS),
};

const questionView = z.object({
  id: z.uuid(),
  channel: z.enum(QUESTION_CHANNELS),
  text: z.string(),
  context: z.string().optional(),
  redactedItems: z.number().int(),
  occurredAt: z.iso.datetime(),
  topicId: z.uuid().optional(),
  recordedBy: actor,
});

const topicView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  name: z.string(),
  notes: z.string().optional(),
  status: topicStatus,
  questionCount: z.number().int(),
  resolvedDocumentId: z.uuid().optional(),
  resolvedAt: z.iso.datetime().optional(),
  allowedActions: z.array(z.enum(['dismiss', 'reopen'])),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const documentView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  topicId: z.uuid(),
  title: z.string(),
  kind: z.enum(GAP_DOCUMENT_KINDS),
  body: z.string(),
  sourceQuestionIds: z.array(z.uuid()),
  status: z.enum(GAP_DOCUMENT_STATUSES),
  review: z
    .object({ approvalId: z.uuid(), submittedAt: z.iso.datetime(), submittedBy: actor })
    .optional(),
  decision: z
    .object({
      outcome: z.enum(['approved', 'changes_requested']),
      by: z.uuid(),
      at: z.iso.datetime(),
      comment: z.string().optional(),
    })
    .optional(),
  brandDocumentId: z.uuid().optional(),
  allowedActions: z.array(z.enum(DOCUMENT_ACTIONS)),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const pageQuery = <S extends readonly [string, ...string[]]>(statuses: S) =>
  z.object({
    status: z.enum(statuses).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
    cursor: z.string().max(256).optional(),
  });

const QUESTION_NOTE =
  'Text is de-identified before it is stored (emails, phone, national ID and card numbers and ' +
  'LINE IDs become placeholders): log the question, never who asked it.';

/**
 * Feedback Loop, first cycle (ADR 0038, ACTION_PLAN §8.12): questions the agent could not answer,
 * grouped by Bangkok week into named gap topics, and gap documents drafted (in the chat) to close
 * them. A gap document enters Brand Brain only when a person with `feedback.approve` approves it.
 */
export const feedbackRoutes: FastifyPluginCallbackZod<{ feedback: FeedbackPort }> = (
  app,
  options,
  done,
) => {
  const feedback = options.feedback;
  const base = '/v1/tenants/:tenantId/brands/:brandId/feedback';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  const cursorOf = (cursor: string | undefined) => {
    if (cursor === undefined) return undefined;
    const decoded = decodeIdCursor(cursor);
    if (!decoded.ok) throw decoded.error;
    return decoded.value;
  };
  const page = <T>(value: { readonly items: T[]; readonly nextBefore?: string }) => ({
    items: value.items,
    ...(value.nextBefore !== undefined && { nextCursor: encodeIdCursor(value.nextBefore) }),
  });

  app.post(
    `${base}/questions`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Record a question the agent could not answer from Brand Brain',
        description: `${QUESTION_NOTE} occurredAt defaults to now; at most 90 days back. Audited as \`feedback.question_recorded\`.`,
        tags: ['feedback'],
        params: brandParams,
        body: z.strictObject({
          channel: z.enum(QUESTION_CHANNELS),
          text: z
            .string()
            .min(1)
            .max(MAX_QUESTION_CHARS * 2),
          context: z
            .string()
            .max(MAX_CONTEXT_CHARS * 2)
            .optional(),
          occurredAt: isoTime.optional(),
        }),
        response: { 201: questionView },
      },
    },
    async (request, reply) => {
      const question = unwrap(
        await feedback.recordQuestion(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(201).send(question);
    },
  );

  app.get(
    `${base}/questions/weekly`,
    {
      config: { access: access.tenant('feedback.read') },
      schema: {
        summary: "A week's unanswered questions, grouped into near-identical ones",
        description:
          'The Monday-to-Sunday week, in Bangkok time, that contains `week` (default: this ' +
          'week). Groups join questions with the same normalised wording or a token-overlap ' +
          'similarity at or above the threshold; largest first. At most 500 questions are ' +
          'grouped (`truncated` says when there were more).',
        tags: ['feedback'],
        params: brandParams,
        querystring: z.object({ week: z.iso.date().optional() }),
        response: {
          200: z.object({
            week: z.object({ start: z.iso.date(), end: z.iso.date() }),
            total: z.number().int(),
            truncated: z.boolean(),
            groups: z.array(
              z.object({
                key: z.uuid(),
                label: z.string(),
                count: z.number().int(),
                questionIds: z.array(z.uuid()),
                examples: z.array(z.string()),
                topicIds: z.array(z.uuid()),
                unassigned: z.number().int(),
                firstAskedAt: z.iso.datetime(),
                lastAskedAt: z.iso.datetime(),
              }),
            ),
            topics: z.array(z.object({ id: z.uuid(), name: z.string(), status: topicStatus })),
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await feedback.weeklyGroups(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query.week,
        ),
      ),
  );

  app.get(
    `${base}/topics`,
    {
      config: { access: access.tenant('feedback.read') },
      schema: {
        summary: 'Gap topics of a brand, newest first, with their question counts',
        tags: ['feedback'],
        params: brandParams,
        querystring: pageQuery(TOPIC_STATUSES),
        response: {
          200: z.object({ items: z.array(topicView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) =>
      page(
        unwrap(
          await feedback.listTopics(requireTenantScope(request.principal), request.params.brandId, {
            status: request.query.status,
            limit: request.query.limit,
            before: cursorOf(request.query.cursor),
          }),
        ),
      ),
  );

  app.post(
    `${base}/topics`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Name a gap topic, optionally with the questions (a weekly group) it covers',
        description:
          'Names are unique per brand, ignoring case (409). Questions already in another topic ' +
          'move to this one. Audited as `feedback.topic_created` and `feedback.questions_assigned`.',
        tags: ['feedback'],
        params: brandParams,
        body: z.strictObject({
          name: z.string().max(MAX_TOPIC_NAME_CHARS * 2),
          notes: z
            .string()
            .max(MAX_TOPIC_NOTES_CHARS * 2)
            .optional(),
          questionIds: questionIds.optional(),
        }),
        response: { 201: topicView },
      },
    },
    async (request, reply) => {
      const topic = unwrap(
        await feedback.createTopic(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(201).send(topic);
    },
  );

  app.get(
    `${base}/topics/:topicId`,
    {
      config: { access: access.tenant('feedback.read') },
      schema: {
        summary: 'One gap topic with its most recent questions and its drafts',
        tags: ['feedback'],
        params: topicParams,
        response: {
          200: topicView.extend({
            questions: z.array(questionView),
            documents: z.array(documentView),
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await feedback.getTopic(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.topicId,
        ),
      ),
  );

  app.patch(
    `${base}/topics/:topicId`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Rename a gap topic or change its notes',
        description: 'null clears the notes. 409 for a resolved topic or a name already taken.',
        tags: ['feedback'],
        params: topicParams,
        body: z.strictObject({
          name: z
            .string()
            .max(MAX_TOPIC_NAME_CHARS * 2)
            .optional(),
          notes: z
            .string()
            .max(MAX_TOPIC_NOTES_CHARS * 2)
            .nullable()
            .optional(),
        }),
        response: { 200: topicView },
      },
    },
    async (request) =>
      unwrap(
        await feedback.updateTopic(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.topicId,
          request.body,
        ),
      ),
  );

  app.post(
    `${base}/topics/:topicId/questions`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Assign questions to a gap topic (merge groups)',
        description:
          'Questions in another topic move here. 409 for a resolved or dismissed topic; 404 when ' +
          'a question is not one of the brand’s.',
        tags: ['feedback'],
        params: topicParams,
        body: z.strictObject({ questionIds }),
        response: { 200: topicView.extend({ assigned: z.number().int() }) },
      },
    },
    async (request) =>
      unwrap(
        await feedback.assignQuestions(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.topicId,
          request.body.questionIds,
        ),
      ),
  );

  for (const [path, action, summary] of [
    ['dismiss', 'dismiss', 'Dismiss an open gap topic (not a real gap, or out of scope)'],
    ['reopen', 'reopen', 'Reopen a dismissed gap topic'],
  ] as const) {
    app.post(
      `${base}/topics/:topicId/${path}`,
      {
        config: { access: access.tenant('feedback.write') },
        schema: {
          summary,
          description: "409 when the topic's status does not allow it.",
          tags: ['feedback'],
          params: topicParams,
          response: { 200: topicView },
        },
      },
      async (request) =>
        unwrap(
          await feedback.moveTopic(
            requireTenantScope(request.principal),
            request.params.brandId,
            request.params.topicId,
            action,
          ),
        ),
    );
  }

  app.get(
    `${base}/documents`,
    {
      config: { access: access.tenant('feedback.read') },
      schema: {
        summary: 'Gap documents of a brand, newest first',
        tags: ['feedback'],
        params: brandParams,
        querystring: pageQuery(GAP_DOCUMENT_STATUSES),
        response: {
          200: z.object({ items: z.array(documentView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) =>
      page(
        unwrap(
          await feedback.listDocuments(
            requireTenantScope(request.principal),
            request.params.brandId,
            {
              status: request.query.status,
              limit: request.query.limit,
              before: cursorOf(request.query.cursor),
            },
          ),
        ),
      ),
  );

  app.post(
    `${base}/documents`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Draft a gap document for an open topic',
        description:
          'Markdown body (at most 20,000 characters) citing the questions it answers, which ' +
          'must be assigned to the topic. One draft per topic at a time (409). Kinds are Brand ' +
          "Brain's, without testimonial. Nothing enters Brand Brain until a person approves it.",
        tags: ['feedback'],
        params: brandParams,
        body: z.strictObject({ topicId: z.uuid(), ...documentFields }),
        response: { 201: documentView },
      },
    },
    async (request, reply) => {
      const document = unwrap(
        await feedback.createDocument(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(201).send(document);
    },
  );

  app.get(
    `${base}/documents/:documentId`,
    {
      config: { access: access.tenant('feedback.read') },
      schema: {
        summary: 'One gap document with its topic and the questions it cites',
        tags: ['feedback'],
        params: documentParams,
        response: {
          200: documentView.extend({
            topic: z.object({ id: z.uuid(), name: z.string(), status: topicStatus }),
            sources: z.array(questionView),
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await feedback.getDocument(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.documentId,
        ),
      ),
  );

  app.patch(
    `${base}/documents/:documentId`,
    {
      config: { access: access.tenant('feedback.write') },
      schema: {
        summary: 'Change a gap document that is still being written',
        description:
          'Only draft and changes_requested documents (409 otherwise); fields left out stay.',
        tags: ['feedback'],
        params: documentParams,
        body: z.strictObject({
          title: documentFields.title.optional(),
          kind: documentFields.kind.optional(),
          body: documentFields.body.optional(),
          sourceQuestionIds: documentFields.sourceQuestionIds.optional(),
        }),
        response: { 200: documentView },
      },
    },
    async (request) =>
      unwrap(
        await feedback.updateDocument(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.documentId,
          request.body,
        ),
      ),
  );

  const step = (
    path: string,
    summary: string,
    description: string,
    handle: (
      scope: ReturnType<typeof requireTenantScope>,
      brandId: string,
      documentId: string,
    ) => ReturnType<FeedbackPort['submitDocument']>,
  ) => {
    app.post(
      `${base}/documents/:documentId/${path}`,
      {
        config: { access: access.tenant('feedback.write') },
        schema: {
          summary,
          description: `${description} 409 when the document's status does not allow it.`,
          tags: ['feedback'],
          params: documentParams,
          response: { 200: documentView },
        },
      },
      async (request) =>
        unwrap(
          await handle(
            requireTenantScope(request.principal),
            request.params.brandId,
            request.params.documentId,
          ),
        ),
    );
  };

  step(
    'submit',
    'Submit a gap document for review (draft or changes_requested → in_review)',
    'Opens a `feedback.gap_document` approval request and moves the topic to in_review, in one ' +
      'transaction. The generic approvals route refuses this kind: it is decided here.',
    (scope, brandId, documentId) => feedback.submitDocument(scope, brandId, documentId),
  );
  step(
    'discard',
    'Discard a gap document that is still being written',
    'The topic goes back to open for a new draft.',
    (scope, brandId, documentId) => feedback.discardDocument(scope, brandId, documentId),
  );

  app.post(
    `${base}/documents/:documentId/approve`,
    {
      config: { access: access.tenant('feedback.approve') },
      schema: {
        summary: 'Approve a gap document: it enters Brand Brain and resolves its topic',
        description:
          'Decides the approval, adds the document to Brand Brain (embedded later by the worker) ' +
          'and resolves the topic, all in one transaction: if any step fails, none happens.',
        tags: ['feedback'],
        params: documentParams,
        body: z.strictObject({
          comment: z.string().max(MAX_DECISION_COMMENT_CHARS).optional(),
        }),
        response: { 200: documentView },
      },
    },
    async (request) =>
      unwrap(
        await feedback.decideDocument(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.documentId,
          { outcome: 'approve', comment: request.body.comment },
        ),
      ),
  );

  app.post(
    `${base}/documents/:documentId/request-changes`,
    {
      config: { access: access.tenant('feedback.approve') },
      schema: {
        summary: 'Send a gap document back with what to change (in_review → changes_requested)',
        description: 'The comment is required; the approval is rejected in the same transaction.',
        tags: ['feedback'],
        params: documentParams,
        body: z.strictObject({ comment: z.string().min(1).max(MAX_DECISION_COMMENT_CHARS) }),
        response: { 200: documentView },
      },
    },
    async (request) =>
      unwrap(
        await feedback.decideDocument(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.documentId,
          { outcome: 'request_changes', comment: request.body.comment },
        ),
      ),
  );

  done();
};
