import { z } from 'zod';
import { field } from './form-state';

/**
 * Content Engine forms (ADR 0037). The limits mirror the API's so the writer sees a Thai message
 * on the field instead of a generic refusal; the API checks everything again.
 */

export const CONTENT_FORMATS = [
  'carousel',
  'reel_script',
  'caption',
  'story',
  'blog_post',
  'linkedin_post',
  'gbp_post',
] as const;

export const CONTENT_CHANNELS = [
  'instagram',
  'facebook',
  'tiktok',
  'linkedin',
  'google_business',
  'website',
  'line',
] as const;

export const CONTENT_AUDIENCES = ['b2c', 'b2b'] as const;
export const CONTENT_LANGUAGES = ['th', 'en'] as const;

type Format = (typeof CONTENT_FORMATS)[number];
type Channel = (typeof CONTENT_CHANNELS)[number];

/** The channels each format is made for (modules/content FORMAT_CHANNELS). */
export const FORMAT_CHANNELS: Readonly<Record<Format, readonly Channel[]>> = {
  carousel: ['instagram', 'facebook', 'tiktok', 'linkedin'],
  reel_script: ['instagram', 'facebook', 'tiktok'],
  caption: ['instagram', 'facebook', 'tiktok', 'linkedin', 'line'],
  story: ['instagram', 'facebook', 'line'],
  blog_post: ['website'],
  linkedin_post: ['linkedin'],
  gbp_post: ['google_business'],
};

/** Body caps in characters (modules/content BODY_LIMITS). */
export const BODY_LIMITS: Readonly<Record<Format, number>> = {
  carousel: 5_000,
  reel_script: 5_000,
  caption: 2_200,
  story: 1_000,
  blog_post: 50_000,
  linkedin_post: 3_000,
  gbp_post: 1_500,
};

const MAX_METRIC = 1_000_000_000;
const charLength = (value: string): number => Array.from(value).length;

/**
 * A `datetime-local` value (YYYY-MM-DDTHH:mm) read as Bangkok time, as an ISO time with offset.
 * Asia/Bangkok is UTC+7 all year.
 */
export function bangkokLocalToIso(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const iso = `${value}:00+07:00`;
  return Number.isNaN(new Date(iso).getTime()) ? undefined : iso;
}

/** An ISO time from the API as the `datetime-local` value of the same instant in Bangkok. */
export function isoToBangkokLocal(iso: string | undefined): string {
  if (iso === undefined) return '';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  return new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

const bangkokTime = (message: string) =>
  z.string().transform((value, context) => {
    const iso = bangkokLocalToIso(value.trim());
    if (iso === undefined) {
      context.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
    return iso;
  });

const optionalBangkokTime = z.string().transform((value, context) => {
  if (value.trim() === '') return null;
  const iso = bangkokLocalToIso(value.trim());
  if (iso === undefined) {
    context.addIssue({ code: 'custom', message: 'วันเวลาไม่ถูกต้อง' });
    return z.NEVER;
  }
  return iso;
});

const hashtags = z
  .string()
  .transform((value) =>
    value
      .split(/[\s,]+/)
      .map((tag) => tag.replace(/^#+/, ''))
      .filter((tag) => tag !== ''),
  )
  .pipe(
    z
      .array(
        z
          .string()
          .max(100, 'แฮชแท็กยาวได้ไม่เกิน 100 ตัวอักษร')
          .regex(/^[\p{L}\p{M}\p{N}_]+$/u, 'แฮชแท็กใช้ได้เฉพาะตัวอักษร ตัวเลข และ _'),
      )
      .max(30, 'ใส่แฮชแท็กได้ไม่เกิน 30 อัน'),
  );

const mediaLinks = z
  .string()
  .transform((value) =>
    value
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  )
  .pipe(
    z
      .array(
        z
          .url({ protocol: /^https$/, error: 'ลิงก์สื่อต้องขึ้นต้นด้วย https://' })
          .max(2048, 'ลิงก์ยาวได้ไม่เกิน 2,048 ตัวอักษร'),
      )
      .max(10, 'ใส่ลิงก์สื่อได้ไม่เกิน 10 ลิงก์'),
  );

const contentForm = z
  .object({
    format: z.enum(CONTENT_FORMATS, { error: 'กรุณาเลือกรูปแบบคอนเทนต์' }),
    channel: z.enum(CONTENT_CHANNELS, { error: 'กรุณาเลือกช่องทาง' }),
    audience: z.enum(CONTENT_AUDIENCES, { error: 'กรุณาเลือกกลุ่มเป้าหมาย' }),
    language: z.enum(CONTENT_LANGUAGES, { error: 'กรุณาเลือกภาษา' }),
    title: z.string().trim().min(1, 'กรุณากรอกหัวข้อ').max(200, 'หัวข้อยาวได้ไม่เกิน 200 ตัวอักษร'),
    body: z.string().trim(),
    hashtags,
    mediaNotes: z.string().trim().max(2000, 'บันทึกสื่อยาวได้ไม่เกิน 2,000 ตัวอักษร'),
    mediaLinks,
    plannedAt: optionalBangkokTime,
  })
  .refine((value) => FORMAT_CHANNELS[value.format].includes(value.channel), {
    path: ['channel'],
    error: 'รูปแบบนี้ใช้กับช่องทางที่เลือกไม่ได้',
  })
  .refine((value) => charLength(value.body) <= BODY_LIMITS[value.format], {
    path: ['body'],
    error: 'เนื้อหายาวเกินกำหนดของรูปแบบนี้',
  });

export type ContentForm = z.output<typeof contentForm>;

export function parseContentForm(form: FormData): ReturnType<typeof contentForm.safeParse> {
  return contentForm.safeParse({
    format: field(form, 'format'),
    channel: field(form, 'channel'),
    audience: field(form, 'audience'),
    language: field(form, 'language'),
    title: field(form, 'title'),
    body: field(form, 'body'),
    hashtags: field(form, 'hashtags'),
    mediaNotes: field(form, 'mediaNotes'),
    mediaLinks: field(form, 'mediaLinks'),
    plannedAt: field(form, 'plannedAt'),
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

export function parseReviewForm(form: FormData): ReturnType<typeof reviewForm.safeParse> {
  return reviewForm.safeParse({
    decision: field(form, 'decision'),
    comment: field(form, 'comment'),
  });
}

const scheduleForm = z.object({ plannedAt: bangkokTime('กรุณาเลือกวันและเวลาที่จะเผยแพร่') });

export function parseScheduleForm(form: FormData): ReturnType<typeof scheduleForm.safeParse> {
  return scheduleForm.safeParse({ plannedAt: field(form, 'plannedAt') });
}

const publishForm = z.object({
  liveUrl: z
    .string()
    .trim()
    .pipe(
      z
        .url({ protocol: /^https$/, error: 'ลิงก์โพสต์ต้องขึ้นต้นด้วย https://' })
        .max(2048, 'ลิงก์ยาวได้ไม่เกิน 2,048 ตัวอักษร'),
    ),
  publishedAt: optionalBangkokTime.transform((value) => value ?? undefined),
});

export function parsePublishForm(form: FormData): ReturnType<typeof publishForm.safeParse> {
  return publishForm.safeParse({
    liveUrl: field(form, 'liveUrl'),
    publishedAt: field(form, 'publishedAt'),
  });
}

const count = z.coerce
  .number({ error: 'กรุณากรอกตัวเลข' })
  .int('กรุณากรอกจำนวนเต็ม')
  .min(0, 'ต้องไม่ติดลบ')
  .max(MAX_METRIC, 'ตัวเลขมากเกินไป');

const metricsForm = z.object({
  reach: count,
  engagements: count,
  linkClicks: count,
  bookings: count,
});

export function parseMetricsForm(form: FormData): ReturnType<typeof metricsForm.safeParse> {
  // An empty box means none: coercing '' would also give 0, but say it on purpose.
  const number = (name: string) => (field(form, name).trim() === '' ? '0' : field(form, name));
  return metricsForm.safeParse({
    reach: number('reach'),
    engagements: number('engagements'),
    linkClicks: number('linkClicks'),
    bookings: number('bookings'),
  });
}

export const SIMPLE_CONTENT_ACTIONS = [
  'draft',
  'submit',
  'unschedule',
  'archive',
  'revise',
] as const;
export const simpleContentAction = z.enum(SIMPLE_CONTENT_ACTIONS);
