import { z } from 'zod';
import { field } from './form-state';
import { id } from './inputs';

/** Form schemas for the Feedback Loop's Server Actions (ADR 0038), with Thai messages. */

/** The API's limits: topic names up to 120 characters, 200 questions per assignment. */
const MAX_TOPIC_NAME = 120;
const MAX_QUESTIONS = 200;

const topicForm = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'กรุณาตั้งชื่อเรื่องที่เอกสารยังขาด')
    .max(MAX_TOPIC_NAME, `ชื่อเรื่องยาวได้ไม่เกิน ${String(MAX_TOPIC_NAME)} ตัวอักษร`),
  questionIds: z
    .array(id)
    .min(1, 'ไม่มีคำถามให้จัดเข้าเรื่องนี้')
    .max(MAX_QUESTIONS, `จัดได้ครั้งละไม่เกิน ${String(MAX_QUESTIONS)} คำถาม`),
});

export type TopicForm = z.output<typeof topicForm>;

/** A topic named from a weekly group: the name and the group's question ids (hidden fields). */
export function parseTopicForm(form: FormData): ReturnType<typeof topicForm.safeParse> {
  return topicForm.safeParse({
    name: field(form, 'name'),
    questionIds: form.getAll('questionId').filter((value) => typeof value === 'string'),
  });
}

const reviewForm = z
  .object({
    decision: z.enum(['approve', 'request_changes'], { error: 'กรุณาเลือกอนุมัติหรือขอแก้ไข' }),
    comment: z
      .string()
      .trim()
      .max(2000, 'ความเห็นยาวได้ไม่เกิน 2,000 ตัวอักษร')
      .transform((value) => (value === '' ? undefined : value)),
  })
  .refine((value) => value.decision === 'approve' || value.comment !== undefined, {
    path: ['comment'],
    error: 'กรุณาบอกว่าต้องแก้ไขอะไร',
  });

export function parseGapReviewForm(form: FormData): ReturnType<typeof reviewForm.safeParse> {
  return reviewForm.safeParse({
    decision: field(form, 'decision'),
    comment: field(form, 'comment'),
  });
}

/** The two moves a person makes on a topic from the board. */
export const topicMove = z.enum(['dismiss', 'reopen']);
