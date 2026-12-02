import {
  createBrandBrainService,
  createScopedBrandBrainUnitOfWork,
  type BrandBrainService,
  type BrandBrainServiceDependencies,
} from '@agency-os/brand-brain';
import {
  documentActions,
  topicActions,
  type BrandId,
  type BrandSource,
  type FeedbackService,
  type GapDocument,
  type GapDocumentId,
  type GapTopic,
  type GapTopicId,
  type KnowledgeBinding,
  type Question,
  type QuestionGroup,
} from '@agency-os/feedback';
import { map, type AppError, type Clock, type IdGenerator, type Result } from '@agency-os/kernel';
import type {
  FeedbackPort,
  GapDocumentDto,
  GapDocumentFieldsDto,
  GapTopicDto,
  QuestionDto,
  QuestionGroupDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * The Feedback Loop in the composition root (ADR 0038). Brand Brain is reached through its
 * public service only: the brand check outside the transaction, and the approved document added
 * inside the feedback transaction through Brand Brain's scoped unit of work, so the approval and
 * the knowledge it lets in commit together.
 */
export function createFeedbackBrandSource(
  brandBrain: Pick<BrandBrainService, 'getBrand'>,
): BrandSource {
  return {
    async brandExists(ref) {
      const brand = await brandBrain.getBrand(ref);
      if (brand.ok) return true;
      if (brand.error.code === 'NOT_FOUND') return false;
      throw brand.error;
    },
  };
}

/** Binds Brand Brain to each feedback transaction (the approval decides what goes in). */
export function createFeedbackKnowledge(deps: {
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Never called when adding a document: embedding happens later in the worker. */
  readonly embedder: BrandBrainServiceDependencies['embedder'];
}): KnowledgeBinding {
  return (trx, scope) => {
    const brandBrain = createBrandBrainService({
      uow: createScopedBrandBrainUnitOfWork(trx, scope, deps.ids),
      embedder: deps.embedder,
      ids: deps.ids,
      clock: deps.clock,
    });
    return {
      async addDocument(document) {
        const added = await brandBrain.addDocument({
          tenantId: scope.tenantId,
          brandId: document.brandId,
          actor: document.actor,
          document: { kind: document.kind, title: document.title, text: document.text },
        });
        return map(added, (value) => ({ documentId: value.document.id, created: value.created }));
      },
    };
  };
}

export function toQuestionDto(question: Question): QuestionDto {
  return {
    id: question.id,
    channel: question.channel,
    text: question.text,
    ...(question.context !== null && { context: question.context }),
    redactedItems: question.redactedItems,
    occurredAt: question.occurredAt.toISOString(),
    ...(question.topicId !== null && { topicId: question.topicId }),
    recordedBy: question.recordedBy,
  };
}

export function toTopicDto(topic: GapTopic, questionCount: number): GapTopicDto {
  return {
    id: topic.id,
    brandId: topic.brandId,
    name: topic.name,
    ...(topic.notes !== null && { notes: topic.notes }),
    status: topic.status,
    questionCount,
    ...(topic.resolvedDocumentId !== null && { resolvedDocumentId: topic.resolvedDocumentId }),
    ...(topic.resolvedAt !== null && { resolvedAt: topic.resolvedAt.toISOString() }),
    allowedActions: topicActions(topic.status),
    createdBy: topic.createdBy,
    createdAt: topic.createdAt.toISOString(),
    updatedAt: topic.updatedAt.toISOString(),
  };
}

export function toGroupDto(group: QuestionGroup): QuestionGroupDto {
  return {
    key: group.key,
    label: group.label,
    count: group.count,
    questionIds: [...group.questionIds],
    examples: [...group.examples],
    topicIds: [...group.topicIds],
    unassigned: group.unassigned,
    firstAskedAt: group.firstAskedAt.toISOString(),
    lastAskedAt: group.lastAskedAt.toISOString(),
  };
}

export function toGapDocumentDto(document: GapDocument): GapDocumentDto {
  return {
    id: document.id,
    brandId: document.brandId,
    topicId: document.topicId,
    title: document.title,
    kind: document.kind,
    body: document.body,
    sourceQuestionIds: [...document.sourceQuestionIds],
    status: document.status,
    ...(document.review !== null && {
      review: {
        approvalId: document.review.approvalId,
        submittedAt: document.review.submittedAt.toISOString(),
        submittedBy: document.review.submittedBy,
      },
    }),
    ...(document.decision !== null && {
      decision: {
        outcome: document.decision.outcome,
        by: document.decision.by,
        at: document.decision.at.toISOString(),
        ...(document.decision.comment !== null && { comment: document.decision.comment }),
      },
    }),
    ...(document.brandDocumentId !== null && { brandDocumentId: document.brandDocumentId }),
    allowedActions: documentActions(document.status),
    createdBy: document.createdBy,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

const summaryDto = (value: { readonly topic: GapTopic; readonly questionCount: number }) =>
  toTopicDto(value.topic, value.questionCount);

function fieldsInput(fields: GapDocumentFieldsDto) {
  return {
    title: fields.title,
    kind: fields.kind,
    body: fields.body,
    sourceQuestionIds: fields.sourceQuestionIds,
  };
}

/** Adapts the feedback service to the HTTP layer's port. Every call acts as the signed-in user. */
export function createFeedbackAdapter(service: FeedbackService): FeedbackPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const acting = (scope: TenantAccessScope, brandId: string) => ({
    ...brand(scope, brandId),
    actor: { type: 'user' as const, id: scope.userId },
  });
  const topic = (scope: TenantAccessScope, brandId: string, topicId: string) => ({
    ...acting(scope, brandId),
    topicId: topicId as GapTopicId,
  });
  const draft = (scope: TenantAccessScope, brandId: string, documentId: string) => ({
    ...acting(scope, brandId),
    documentId: documentId as GapDocumentId,
  });
  const pageOf = <T, D>(
    page: Result<{ readonly items: readonly T[]; readonly nextBefore?: string }, AppError>,
    toDto: (item: T) => D,
  ) =>
    map(page, (value) => ({
      items: value.items.map(toDto),
      ...(value.nextBefore !== undefined && { nextBefore: value.nextBefore }),
    }));

  return {
    async recordQuestion(scope, brandId, question) {
      const recorded = await service.recordQuestion({
        ...acting(scope, brandId),
        input: {
          channel: question.channel,
          text: question.text,
          context: question.context,
          occurredAt: question.occurredAt === undefined ? undefined : new Date(question.occurredAt),
        },
      });
      return map(recorded, toQuestionDto);
    },

    async weeklyGroups(scope, brandId, week) {
      const groups = await service.weeklyGroups({ ...brand(scope, brandId), week });
      return map(groups, (value) => ({
        week: { start: value.week.start, end: value.week.end },
        total: value.total,
        truncated: value.truncated,
        groups: value.groups.map(toGroupDto),
        topics: value.topics.map((item) => ({ id: item.id, name: item.name, status: item.status })),
      }));
    },

    async listTopics(scope, brandId, query) {
      return pageOf(await service.listTopics({ ...brand(scope, brandId), ...query }), summaryDto);
    },

    async createTopic(scope, brandId, input) {
      const created = await service.createTopic({
        ...acting(scope, brandId),
        input: { name: input.name, notes: input.notes },
        questionIds: input.questionIds,
      });
      return map(created, summaryDto);
    },

    async getTopic(scope, brandId, topicId) {
      const details = await service.getTopic({
        ...brand(scope, brandId),
        topicId: topicId as GapTopicId,
      });
      return map(details, (value) => ({
        ...summaryDto(value),
        questions: value.questions.map(toQuestionDto),
        documents: value.documents.map(toGapDocumentDto),
      }));
    },

    async updateTopic(scope, brandId, topicId, fields) {
      return map(
        await service.updateTopic({ ...topic(scope, brandId, topicId), input: fields }),
        summaryDto,
      );
    },

    async assignQuestions(scope, brandId, topicId, questionIds) {
      const assigned = await service.assignQuestions({
        ...topic(scope, brandId, topicId),
        questionIds,
      });
      return map(assigned, (value) => ({ ...summaryDto(value), assigned: value.assigned }));
    },

    async moveTopic(scope, brandId, topicId, action) {
      const command = topic(scope, brandId, topicId);
      const moved =
        action === 'dismiss'
          ? await service.dismissTopic(command)
          : await service.reopenTopic(command);
      return map(moved, summaryDto);
    },

    async listDocuments(scope, brandId, query) {
      return pageOf(
        await service.listDocuments({ ...brand(scope, brandId), ...query }),
        toGapDocumentDto,
      );
    },

    async createDocument(scope, brandId, input) {
      const created = await service.createDocument({
        ...acting(scope, brandId),
        topicId: input.topicId as GapTopicId,
        input: fieldsInput(input),
      });
      return map(created, toGapDocumentDto);
    },

    async getDocument(scope, brandId, documentId) {
      const details = await service.getDocument({
        ...brand(scope, brandId),
        documentId: documentId as GapDocumentId,
      });
      return map(details, (value) => ({
        ...toGapDocumentDto(value.document),
        topic: { id: value.topic.id, name: value.topic.name, status: value.topic.status },
        sources: value.sources.map(toQuestionDto),
      }));
    },

    async updateDocument(scope, brandId, documentId, fields) {
      return map(
        await service.updateDocument({
          ...draft(scope, brandId, documentId),
          input: fieldsInput(fields),
        }),
        toGapDocumentDto,
      );
    },

    async submitDocument(scope, brandId, documentId) {
      return map(await service.submitDocument(draft(scope, brandId, documentId)), toGapDocumentDto);
    },

    async discardDocument(scope, brandId, documentId) {
      return map(
        await service.discardDocument(draft(scope, brandId, documentId)),
        toGapDocumentDto,
      );
    },

    async decideDocument(scope, brandId, documentId, decision) {
      const command = {
        ...brand(scope, brandId),
        documentId: documentId as GapDocumentId,
        userId: scope.userId,
      };
      const decided =
        decision.outcome === 'approve'
          ? await service.approveDocument({ ...command, comment: decision.comment })
          : await service.requestChanges({ ...command, comment: decision.comment ?? '' });
      return map(decided, toGapDocumentDto);
    },
  };
}
