import Link from 'next/link';
import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type {
  GapDocument,
  GapDocumentDetails,
  GapTopic,
  Question,
  TopicMove,
  WeeklyGroups,
} from '../server/api/feedback-client';
import { Badge, EmptyState } from './components';
import {
  DOCUMENT_TONE,
  gapDocumentStatusLabel,
  questionChannelLabel,
  TOPIC_COLUMNS,
  TOPIC_TONE,
  topicStatusLabel,
} from './feedback-labels';
import { formatDateTime } from './format';
import { ActionButton } from './forms/action-button';
import { NameTopicForm } from './forms/feedback-forms';
import type { FormAction } from './forms/use-action-form';
import { documentKindLabel } from './labels';

/**
 * The Feedback Loop's screens (ADR 0038): this week's unanswered questions grouped, the gap
 * topics they became, and the drafted documents waiting for a person. Question texts and drafts
 * came from customers and a chat: they are rendered as text, never as HTML.
 */

/** A week's groups, each with its examples and either its topics or a form to name one. */
export function WeeklyGroupList({
  week,
  nameAction,
}: {
  readonly week: WeeklyGroups;
  /** The bound Server Action that names a topic from a group's questions. */
  readonly nameAction: FormAction<FormState>;
}): ReactNode {
  if (week.groups.length === 0) {
    return <EmptyState>สัปดาห์นี้ยังไม่มีคำถามที่ตอบไม่ได้</EmptyState>;
  }
  const topicName = new Map(week.topics.map((topic) => [topic.id, topic.name]));
  return (
    <div className="space-y-4">
      {week.truncated ? (
        <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          สัปดาห์นี้มีคำถามมากกว่าที่จัดกลุ่มได้ในครั้งเดียว แสดงเฉพาะ {week.total} คำถามแรก
        </p>
      ) : null}
      <ul className="space-y-4">
        {week.groups.map((group) => (
          <li key={group.key} className="rounded-md border border-slate-200 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-900">{group.label}</span>
              <Badge tone="info">{`ถูกถาม ${String(group.count)} ครั้ง`}</Badge>
              {group.topicIds.map((id) => (
                <Badge key={id} tone="neutral">
                  {`เรื่อง: ${topicName.get(id) ?? id}`}
                </Badge>
              ))}
            </div>
            <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-slate-600">
              {group.examples.map((example) => (
                <li key={example}>{example}</li>
              ))}
            </ul>
            <p className="mb-3 text-xs text-slate-500">
              ถามครั้งแรก {formatDateTime(group.firstAskedAt)} · ล่าสุด{' '}
              {formatDateTime(group.lastAskedAt)}
            </p>
            {group.unassigned === group.count ? (
              <NameTopicForm
                action={nameAction}
                groupKey={group.key}
                questionIds={group.questionIds}
                suggestedName={group.label.slice(0, 120)}
              />
            ) : group.unassigned > 0 ? (
              <p className="text-sm text-slate-600">
                {`มี ${String(group.unassigned)} คำถามที่ยังไม่อยู่ในเรื่องใด ให้แชตจัดเข้าเรื่องเดิมด้วยคำสั่ง review_knowledge_gaps`}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The topics, one column per status in the order a topic moves through them. */
export function TopicBoard({
  topics,
  moveAction,
}: {
  readonly topics: readonly GapTopic[];
  /** Builds the bound Server Action that dismisses or reopens one topic. */
  readonly moveAction: (topicId: string, move: TopicMove) => FormAction<FormState>;
}): ReactNode {
  if (topics.length === 0) {
    return <EmptyState>ยังไม่มีเรื่องที่เอกสารขาด ตั้งเรื่องจากกลุ่มคำถามด้านบน</EmptyState>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
      {TOPIC_COLUMNS.map((status) => {
        const column = topics.filter((topic) => topic.status === status);
        return (
          <section key={status} aria-label={topicStatusLabel(status)} className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-700">
              {topicStatusLabel(status)} ({column.length})
            </h3>
            {column.map((topic) => (
              <article key={topic.id} className="space-y-2 rounded-md border border-slate-200 p-3">
                <p className="font-medium text-slate-900">{topic.name}</p>
                <p className="text-xs text-slate-500">{`${String(topic.questionCount)} คำถาม`}</p>
                {topic.notes === undefined ? null : (
                  <p className="text-sm text-slate-600">{topic.notes}</p>
                )}
                {topic.allowedActions.map((move) => (
                  <ActionButton
                    key={move}
                    action={moveAction(topic.id, move)}
                    label={move === 'dismiss' ? 'ปิดเรื่อง' : 'เปิดอีกครั้ง'}
                    pendingLabel="กำลังบันทึก…"
                  />
                ))}
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** Drafted documents with their status, linking to the review page. */
export function GapDocumentList({
  documents,
  documentHref,
}: {
  readonly documents: readonly GapDocument[];
  readonly documentHref: (id: string) => string;
}): ReactNode {
  if (documents.length === 0) {
    return <EmptyState>ยังไม่มีเอกสารที่รอตรวจ</EmptyState>;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {documents.map((document) => (
        <li key={document.id} className="flex flex-wrap items-center gap-3 py-3">
          <Badge tone={DOCUMENT_TONE[document.status]}>
            {gapDocumentStatusLabel(document.status)}
          </Badge>
          <Link href={documentHref(document.id)} className="font-medium text-sky-700 underline">
            {document.title}
          </Link>
          <span className="text-sm text-slate-500">
            {documentKindLabel(document.kind)} · อ้างอิง {document.sourceQuestionIds.length} คำถาม
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The drafted document as written: Markdown shown as plain text, so nothing in it runs. */
export function GapDocumentPreview({
  document,
}: {
  readonly document: GapDocumentDetails;
}): ReactNode {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={DOCUMENT_TONE[document.status]}>
          {gapDocumentStatusLabel(document.status)}
        </Badge>
        <Badge tone={TOPIC_TONE[document.topic.status]}>{`เรื่อง: ${document.topic.name}`}</Badge>
        <span className="text-sm text-slate-500">{documentKindLabel(document.kind)}</span>
      </div>
      <h3 className="text-lg font-semibold text-slate-900">{document.title}</h3>
      <pre className="rounded-md bg-slate-50 p-4 font-sans text-sm whitespace-pre-wrap text-slate-800">
        {document.body}
      </pre>
    </div>
  );
}

/** The de-identified questions a document cites as its reason to exist. */
export function SourceQuestions({
  questions,
}: {
  readonly questions: readonly Question[];
}): ReactNode {
  if (questions.length === 0) return <EmptyState>ไม่มีคำถามอ้างอิง</EmptyState>;
  return (
    <ul className="space-y-2">
      {questions.map((question) => (
        <li key={question.id} className="rounded-md border border-slate-200 p-3 text-sm">
          <p className="text-slate-900">{question.text}</p>
          <p className="mt-1 text-xs text-slate-500">
            {questionChannelLabel(question.channel)} · {formatDateTime(question.occurredAt)}
            {question.context === undefined ? '' : ` · ${question.context}`}
          </p>
        </li>
      ))}
    </ul>
  );
}
