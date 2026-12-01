import { z } from 'zod';
import { field } from './form-state';

/** Ids arrive from the browser (bound action arguments), so they are validated like any input. */
export const id = z.uuid({ error: 'รหัสอ้างอิงไม่ถูกต้อง' });

export const DOCUMENT_KINDS = [
  'service_doc',
  'website',
  'faq',
  'testimonial',
  'policy',
  'note',
] as const;

export const ERASURE_REASONS = [
  'client_request',
  'data_subject_request',
  'retention_expired',
  'ingested_in_error',
] as const;

const brandForm = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อแบรนด์').max(200, 'ชื่อแบรนด์ยาวได้ไม่เกิน 200 ตัวอักษร'),
});

const documentForm = z.object({
  kind: z.enum(DOCUMENT_KINDS, { error: 'กรุณาเลือกประเภทเอกสาร' }),
  title: z.string().trim().min(1, 'กรุณากรอกชื่อเอกสาร').max(300, 'ชื่อเอกสารยาวได้ไม่เกิน 300 ตัวอักษร'),
  text: z
    .string()
    .trim()
    .min(1, 'กรุณาใส่เนื้อหาเอกสาร')
    .max(1_000_000, 'เนื้อหายาวได้ไม่เกิน 1,000,000 ตัวอักษร'),
  sourceUri: z
    .union([
      z.literal(''),
      z.url({ protocol: /^https?$/, error: 'ลิงก์ต้นทางต้องขึ้นต้นด้วย http:// หรือ https://' }).max(2048),
    ])
    .transform((value) => (value === '' ? undefined : value)),
});

const erasureForm = z.object({
  reason: z.enum(ERASURE_REASONS, { error: 'กรุณาเลือกเหตุผลในการลบ' }),
});

const searchForm = z.object({
  query: z.string().trim().min(1, 'กรุณาพิมพ์สิ่งที่ต้องการค้นหา').max(1000, 'คำค้นยาวได้ไม่เกิน 1,000 ตัวอักษร'),
});

const decisionForm = z.object({
  decision: z.enum(['approve', 'reject'], { error: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' }),
  note: z
    .string()
    .trim()
    .max(2000, 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร')
    .transform((value) => (value === '' ? undefined : value)),
});

export const profileVersion = z.coerce
  .number({ error: 'เวอร์ชันไม่ถูกต้อง' })
  .int('เวอร์ชันไม่ถูกต้อง')
  .positive('เวอร์ชันไม่ถูกต้อง');

export function parseBrandForm(form: FormData): ReturnType<typeof brandForm.safeParse> {
  return brandForm.safeParse({ name: field(form, 'name') });
}

export function parseDocumentForm(form: FormData): ReturnType<typeof documentForm.safeParse> {
  return documentForm.safeParse({
    kind: field(form, 'kind'),
    title: field(form, 'title'),
    text: field(form, 'text'),
    sourceUri: field(form, 'sourceUri').trim(),
  });
}

export function parseErasureForm(form: FormData): ReturnType<typeof erasureForm.safeParse> {
  return erasureForm.safeParse({ reason: field(form, 'reason') });
}

export function parseSearchForm(form: FormData): ReturnType<typeof searchForm.safeParse> {
  return searchForm.safeParse({ query: field(form, 'query') });
}

export function parseDecisionForm(form: FormData): ReturnType<typeof decisionForm.safeParse> {
  return decisionForm.safeParse({ decision: field(form, 'decision'), note: field(form, 'note') });
}
