import { describe, expect, it } from 'vitest';
import {
  bangkokLocalToIso,
  isoToBangkokLocal,
  parseContentForm,
  parseMetricsForm,
  parsePublishForm,
  parseReviewForm,
  parseScheduleForm,
  simpleContentAction,
} from './content-inputs';
import { invalidForm } from './form-state';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const DRAFT = {
  format: 'caption',
  channel: 'instagram',
  audience: 'b2c',
  language: 'th',
  title: '  Sound bath  ',
  body: '  ผ่อนคลาย  ',
  hashtags: '#SoundBath, ผ่อนคลาย  #sound_bath',
  mediaNotes: ' คลิป session ',
  mediaLinks: ' https://drive.example.com/a \n\nhttps://drive.example.com/b',
  plannedAt: '2026-12-06T19:00',
};

const errorsOf = (result: ReturnType<typeof parseContentForm>) => {
  if (result.success) return {};
  const state = invalidForm(result.error);
  return state.status === 'error' ? (state.fieldErrors ?? {}) : {};
};

describe('Bangkok times', () => {
  it('reads a datetime-local value as Bangkok time and back', () => {
    expect(bangkokLocalToIso('2026-12-06T19:00')).toBe('2026-12-06T19:00:00+07:00');
    expect(isoToBangkokLocal('2026-12-06T12:00:00.000Z')).toBe('2026-12-06T19:00');
    expect(isoToBangkokLocal('2026-12-06T17:30:00.000Z')).toBe('2026-12-07T00:30');
  });

  it.each(['', '2026-12-06', '2026-13-06T19:00', '06/12/2026 19:00'])(
    'refuses %j as a time',
    (value) => {
      expect(bangkokLocalToIso(value)).toBeUndefined();
    },
  );

  it('shows nothing for a missing or broken time', () => {
    expect(isoToBangkokLocal(undefined)).toBe('');
    expect(isoToBangkokLocal('nope')).toBe('');
  });
});

describe('parseContentForm: the creator brief', () => {
  const TREND = '01938F3E-0000-7000-8000-0000000000F1';

  it('reads the brief, blank boxes as none', () => {
    const blank = parseContentForm(form(DRAFT));
    expect(blank.success && blank.data).toMatchObject({
      goal: null,
      hook: null,
      hookType: null,
      trendSignalIds: [],
      variantGroup: null,
      variantLabel: null,
    });
    const full = parseContentForm(
      form({
        ...DRAFT,
        goal: 'line_add',
        hook: ' นอนดึก? ',
        hookType: 'question',
        trendSignalIds: `${TREND}, ${TREND.toLowerCase()}`,
        variantGroup: 'Dec-Sleep',
        variantLabel: 'B',
      }),
    );
    expect(full.success && full.data).toMatchObject({
      goal: 'line_add',
      hook: 'นอนดึก?',
      hookType: 'question',
      trendSignalIds: [TREND.toLowerCase(), TREND.toLowerCase()],
      variantGroup: 'dec-sleep',
      variantLabel: 'b',
    });
  });

  it.each([
    [{ goal: 'fame' }, 'goal'],
    [{ hookType: 'pun' }, 'hookType'],
    [{ hook: 'ก'.repeat(301) }, 'hook'],
    [{ trendSignalIds: 'not-an-id' }, 'trendSignalIds.0'],
    [
      {
        trendSignalIds: Array.from(
          { length: 6 },
          (_, i) => `01938f3e-0000-7000-8000-00000000000${String(i)}`,
        ).join(' '),
      },
      'trendSignalIds',
    ],
    [{ variantGroup: 'has space' }, 'variantGroup'],
    [{ variantGroup: 'g', variantLabel: 'a-b' }, 'variantLabel'],
    [{ variantLabel: 'a' }, 'variantLabel'],
  ])('refuses %o on %s', (overrides, fieldName) => {
    expect(errorsOf(parseContentForm(form({ ...DRAFT, ...overrides })))).toHaveProperty(fieldName);
  });
});

describe('parseContentForm', () => {
  it('trims, splits hashtags and links, and turns the plan into an ISO time', () => {
    expect(parseContentForm(form(DRAFT))).toMatchObject({
      success: true,
      data: {
        format: 'caption',
        channel: 'instagram',
        title: 'Sound bath',
        body: 'ผ่อนคลาย',
        hashtags: ['SoundBath', 'ผ่อนคลาย', 'sound_bath'],
        mediaNotes: 'คลิป session',
        mediaLinks: ['https://drive.example.com/a', 'https://drive.example.com/b'],
        plannedAt: '2026-12-06T19:00:00+07:00',
      },
    });
  });

  it('reads blank optional fields as none', () => {
    const result = parseContentForm(
      form({ ...DRAFT, body: '', hashtags: '', mediaNotes: '', mediaLinks: '', plannedAt: '' }),
    );
    expect(result).toMatchObject({
      success: true,
      data: { body: '', hashtags: [], mediaNotes: '', mediaLinks: [], plannedAt: null },
    });
  });

  it.each([
    [{ format: 'tweet' }, 'format', 'กรุณาเลือกรูปแบบคอนเทนต์'],
    [{ format: 'gbp_post' }, 'channel', 'รูปแบบนี้ใช้กับช่องทางที่เลือกไม่ได้'],
    [{ audience: '' }, 'audience', 'กรุณาเลือกกลุ่มเป้าหมาย'],
    [{ language: 'fr' }, 'language', 'กรุณาเลือกภาษา'],
    [{ title: ' ' }, 'title', 'กรุณากรอกหัวข้อ'],
    [{ body: 'ก'.repeat(2_201) }, 'body', 'เนื้อหายาวเกินกำหนดของรูปแบบนี้'],
    [{ hashtags: 'ok #emoji🙂' }, 'hashtags.1', 'แฮชแท็กใช้ได้เฉพาะตัวอักษร ตัวเลข และ _'],
    [
      { hashtags: Array.from({ length: 31 }, (_, i) => `t${String(i)}`).join(' ') },
      'hashtags',
      'ใส่แฮชแท็กได้ไม่เกิน 30 อัน',
    ],
    [{ mediaLinks: 'http://drive.example.com/a' }, 'mediaLinks.0', 'ลิงก์สื่อต้องขึ้นต้นด้วย https://'],
    [{ mediaNotes: 'ก'.repeat(2_001) }, 'mediaNotes', 'บันทึกสื่อยาวได้ไม่เกิน 2,000 ตัวอักษร'],
    [{ plannedAt: 'tomorrow' }, 'plannedAt', 'วันเวลาไม่ถูกต้อง'],
  ])('reports %o on %s in Thai', (overrides, path, message) => {
    expect(errorsOf(parseContentForm(form({ ...DRAFT, ...overrides })))[path]).toBe(message);
  });
});

describe('the review, schedule, publish and metrics forms', () => {
  it('approves without a comment but sends back only with one', () => {
    expect(parseReviewForm(form({ decision: 'approve', comment: ' ' }))).toMatchObject({
      success: true,
      data: { decision: 'approve', comment: undefined },
    });
    expect(parseReviewForm(form({ decision: 'request_changes', comment: ' แก้ ' }))).toMatchObject({
      success: true,
      data: { comment: 'แก้' },
    });
    expect(parseReviewForm(form({ decision: 'request_changes', comment: '' })).success).toBe(false);
    expect(parseReviewForm(form({ decision: 'maybe', comment: '' })).success).toBe(false);
  });

  it('schedules only with a time', () => {
    expect(parseScheduleForm(form({ plannedAt: '2026-12-06T19:00' }))).toMatchObject({
      success: true,
      data: { plannedAt: '2026-12-06T19:00:00+07:00' },
    });
    expect(parseScheduleForm(form({ plannedAt: '' })).success).toBe(false);
  });

  it('publishes with an https link and an optional time', () => {
    expect(
      parsePublishForm(form({ liveUrl: ' https://www.instagram.com/p/abc/ ', publishedAt: '' })),
    ).toMatchObject({
      success: true,
      data: { liveUrl: 'https://www.instagram.com/p/abc/', publishedAt: undefined },
    });
    expect(
      parsePublishForm(form({ liveUrl: 'https://x.com/1', publishedAt: '2026-12-06T19:05' })),
    ).toMatchObject({ success: true, data: { publishedAt: '2026-12-06T19:05:00+07:00' } });
    expect(parsePublishForm(form({ liveUrl: 'http://x.com/1', publishedAt: '' })).success).toBe(
      false,
    );
  });

  it('reads results as whole numbers, an empty box as zero', () => {
    expect(
      parseMetricsForm(form({ reach: '1200', engagements: '80', linkClicks: '', bookings: '2' })),
    ).toEqual({
      success: true,
      data: { reach: 1200, engagements: 80, linkClicks: 0, bookings: 2 },
    });
    for (const bad of ['-1', '1.5', 'many', '1000000001']) {
      expect(
        parseMetricsForm(form({ reach: bad, engagements: '0', linkClicks: '0', bookings: '0' }))
          .success,
      ).toBe(false);
    }
  });

  it('knows the simple transitions by their path', () => {
    expect(simpleContentAction.safeParse('submit').success).toBe(true);
    expect(simpleContentAction.safeParse('approve').success).toBe(false);
  });
});
