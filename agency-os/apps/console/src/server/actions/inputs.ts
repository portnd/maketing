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

const searchConsoleForm = z.object({
  property: z
    .string()
    .trim()
    .min(1, 'กรุณากรอก property ของ Search Console')
    .max(500, 'property ยาวได้ไม่เกิน 500 ตัวอักษร')
    .refine(
      (value) => /^(https?:\/\/\S+|sc-domain:\S+)$/i.test(value),
      'ใช้รูปแบบ https://example.com/ หรือ sc-domain:example.com',
    ),
});

const ga4Form = z.object({
  property: z
    .string()
    .trim()
    .min(1, 'กรุณากรอก Property ID ของ GA4')
    .refine(
      (value) => /^(properties\/)?\d{1,20}$/.test(value),
      'ใช้ Property ID ที่เป็นตัวเลข เช่น 123456789 (ไม่ใช่ Measurement ID ที่ขึ้นต้นด้วย G-)',
    ),
});

const metaForm = z.object({
  property: z
    .string()
    .trim()
    .min(1, 'กรุณากรอกเลขบัญชีโฆษณา Meta')
    .refine(
      (value) => /^(act_)?\d{1,20}$/.test(value),
      'ใช้เลขบัญชีโฆษณา เช่น act_1234567890 หรือ 1234567890',
    ),
  // Whitespace around a pasted token is never part of it.
  accessToken: z
    .string()
    .trim()
    .min(1, 'กรุณาวาง access token ของ System User')
    .refine(
      (value) => /^[A-Za-z0-9_\-|.]{20,1024}$/.test(value),
      'token ไม่ถูกรูปแบบ: คัดลอก token ของ System User มาทั้งก้อน',
    ),
});

/** A connection to add: Google sources need only the property, Meta also its token. */
export interface ConnectionInput {
  readonly property: string;
  readonly accessToken?: string;
}

export function parseConnectionForm(
  provider: 'search_console' | 'ga4' | 'meta_ads',
  form: FormData,
): z.ZodSafeParseResult<ConnectionInput> {
  if (provider === 'meta_ads') {
    return metaForm.safeParse({
      property: field(form, 'property'),
      accessToken: field(form, 'accessToken'),
    });
  }
  const schema = provider === 'ga4' ? ga4Form : searchConsoleForm;
  return schema.safeParse({ property: field(form, 'property') });
}
