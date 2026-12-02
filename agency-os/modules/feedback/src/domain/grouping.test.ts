import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bangkokDate,
  bangkokWeek,
  GROUP_EXAMPLES,
  groupQuestions,
  type GroupableQuestion,
} from './grouping.js';

const at = (iso: string) => new Date(iso);
const q = (
  id: string,
  text: string,
  occurredAt = '2026-12-01T03:00:00.000Z',
  topicId: string | null = null,
): GroupableQuestion => ({ id, text, occurredAt: at(occurredAt), topicId });

describe('bangkokWeek', () => {
  it('finds the Monday-to-Sunday week in Bangkok time', () => {
    expect(bangkokWeek('2026-12-02')).toEqual({
      ok: true,
      value: {
        start: '2026-11-30',
        end: '2026-12-06',
        from: at('2026-11-29T17:00:00.000Z'),
        to: at('2026-12-06T17:00:00.000Z'),
      },
    });
  });

  it.each([
    ['a Monday', '2026-11-30'],
    ['a Sunday', '2026-12-06'],
  ])('keeps %s in its own week', (_name, date) => {
    const week = bangkokWeek(date);
    expect(week.ok && week.value.start).toBe('2026-11-30');
  });

  it('crosses a year boundary', () => {
    const week = bangkokWeek('2027-01-01');
    expect(week.ok && [week.value.start, week.value.end]).toEqual(['2026-12-28', '2027-01-03']);
  });

  it.each(['2026-02-30', '02-12-2026', '1999-12-31', '2101-01-01', ''])('refuses %j', (value) => {
    const week = bangkokWeek(value);
    expect(week.ok ? undefined : week.error.details).toEqual({ field: 'week' });
  });

  it('reads the Bangkok date of an instant', () => {
    expect(bangkokDate(at('2026-12-01T16:59:59.999Z'))).toBe('2026-12-01');
    expect(bangkokDate(at('2026-12-01T17:00:00.000Z'))).toBe('2026-12-02');
  });

  it('puts every instant inside the week of its own Bangkok date', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: at('2000-01-03T00:00:00Z'),
          max: at('2100-12-25T00:00:00Z'),
          noInvalidDate: true,
        }),
        (instant) => {
          const week = bangkokWeek(bangkokDate(instant));
          expect(week.ok).toBe(true);
          const value = week.ok ? week.value : undefined;
          expect(value !== undefined && value.from <= instant && instant < value.to).toBe(true);
          expect(value && value.to.getTime() - value.from.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
        },
      ),
    );
  });
});

describe('groupQuestions', () => {
  it('groups near-identical questions and keeps different ones apart', () => {
    const groups = groupQuestions([
      q('01-a', 'มีที่จอดรถไหมครับ', '2026-12-01T03:00:00Z'),
      q('01-b', 'ราคาเท่าไหร่ครับ', '2026-12-01T04:00:00Z'),
      q('01-c', 'มีที่จอดรถมั้ยคะ', '2026-12-02T03:00:00Z', 'topic-2'),
      q('01-d', 'มีที่จอดรถไหม?', '2026-12-03T03:00:00Z', 'topic-1'),
      q('01-e', 'ราคาเท่าไรคะ', '2026-12-01T05:00:00Z'),
    ]);
    expect(groups).toEqual([
      {
        key: '01-a',
        label: 'มีที่จอดรถไหมครับ',
        normalized: 'มี ที่ จอด รถ',
        count: 3,
        questionIds: ['01-a', '01-c', '01-d'],
        examples: ['มีที่จอดรถไหมครับ', 'มีที่จอดรถมั้ยคะ', 'มีที่จอดรถไหม?'],
        topicIds: ['topic-1', 'topic-2'],
        unassigned: 1,
        firstAskedAt: at('2026-12-01T03:00:00Z'),
        lastAskedAt: at('2026-12-03T03:00:00Z'),
      },
      {
        key: '01-b',
        label: 'ราคาเท่าไหร่ครับ',
        normalized: 'ราคา เท่า ไหร่',
        count: 2,
        questionIds: ['01-b', '01-e'],
        examples: ['ราคาเท่าไหร่ครับ', 'ราคาเท่าไรคะ'],
        topicIds: [],
        unassigned: 2,
        firstAskedAt: at('2026-12-01T04:00:00Z'),
        lastAskedAt: at('2026-12-01T05:00:00Z'),
      },
    ]);
  });

  it('labels a group with its most asked wording and shows each example once', () => {
    const groups = groupQuestions([
      q('1', 'Is there parking?', '2026-12-01T01:00:00Z'),
      q('2', 'is there any parking', '2026-12-01T02:00:00Z'),
      q('3', 'is there any parking', '2026-12-01T03:00:00Z'),
      q('4', 'Is there any parking?', '2026-12-01T04:00:00Z'),
      q('5', 'IS THERE ANY PARKING', '2026-12-01T05:00:00Z'),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe('is there any parking');
    expect(groups[0]?.examples).toEqual([
      'Is there parking?',
      'is there any parking',
      'Is there any parking?',
    ]);
    expect(groups[0]?.examples).toHaveLength(GROUP_EXAMPLES);
  });

  it('links questions through a chain of near-identical wordings (single linkage)', () => {
    const groups = groupQuestions([
      q('1', 'is there parking'),
      q('2', 'is there any parking'),
      q('3', 'is there any free parking'),
    ]);
    expect(groups.map((group) => group.questionIds)).toEqual([['1', '2', '3']]);
  });

  it('orders equal-sized groups by the most recent question, then by key', () => {
    const groups = groupQuestions([
      q('1', 'ราคาเท่าไหร่', '2026-12-01T01:00:00Z'),
      q('2', 'มีที่จอดรถไหม', '2026-12-02T01:00:00Z'),
      q('3', 'เปิดกี่โมง', '2026-12-02T01:00:00Z'),
    ]);
    expect(groups.map((group) => group.key)).toEqual(['2', '3', '1']);
  });

  it('groups questions with nothing left after normalisation together', () => {
    const groups = groupQuestions([q('1', '???'), q('2', '[redacted-phone]'), q('3', 'ครับ')]);
    expect(groups.map((group) => [group.normalized, group.count])).toEqual([['', 3]]);
  });

  it('returns no groups for no questions', () => {
    expect(groupQuestions([])).toEqual([]);
  });
});

/** Questions drawn from a small vocabulary, so near-identical ones actually occur. */
const WORDINGS = [
  'มีที่จอดรถไหมครับ',
  'มีที่จอดรถมั้ยคะ',
  'จอดรถได้ที่ไหน',
  'ราคาเท่าไหร่',
  'ราคาเท่าไรคะ',
  'คนท้องทำได้ไหม',
  'เปิดกี่โมง',
  'เปิดกี่โมงถึงกี่โมง',
  'Is there parking?',
  'is there any parking',
  'Do you offer home sessions?',
  'รับบัตรเครดิตไหม',
  '???',
];

const questionsArb = fc
  .uniqueArray(
    fc.record({
      id: fc.uuid(),
      text: fc.oneof(fc.constantFrom(...WORDINGS), fc.string({ maxLength: 30 })),
      occurredAt: fc.date({
        min: at('2026-11-30T00:00:00Z'),
        max: at('2026-12-06T00:00:00Z'),
        noInvalidDate: true,
      }),
      topicId: fc.option(fc.constantFrom('t-1', 't-2'), { nil: null }),
    }),
    { selector: (question) => question.id, maxLength: 40 },
  )
  .map((questions): GroupableQuestion[] => questions);

describe('groupQuestions properties', () => {
  it('is deterministic', () => {
    fc.assert(
      fc.property(questionsArb, (questions) => {
        expect(groupQuestions(questions)).toEqual(groupQuestions(questions));
      }),
    );
  });

  it('does not depend on the order the questions arrive in', () => {
    fc.assert(
      fc.property(
        questionsArb.chain((questions) =>
          fc.tuple(
            fc.constant(questions),
            fc.shuffledSubarray(questions, { minLength: questions.length }),
          ),
        ),
        ([questions, shuffled]) => {
          expect(groupQuestions(shuffled)).toEqual(groupQuestions(questions));
        },
      ),
    );
  });

  it('puts every question in exactly one group', () => {
    fc.assert(
      fc.property(questionsArb, (questions) => {
        const groups = groupQuestions(questions);
        const placed = groups.flatMap((group) => group.questionIds);
        expect([...placed].sort()).toEqual(questions.map((question) => question.id).sort());
        for (const group of groups) {
          expect(group.count).toBe(group.questionIds.length);
          expect(group.questionIds).toContain(group.key);
          expect(group.unassigned).toBeLessThanOrEqual(group.count);
        }
      }),
    );
  });

  it('keeps identical wordings together', () => {
    fc.assert(
      fc.property(questionsArb, (questions) => {
        const groupOf = new Map<string, string>();
        for (const group of groupQuestions(questions)) {
          for (const id of group.questionIds) groupOf.set(id, group.key);
        }
        for (const a of questions) {
          const sameWording = questions.filter((b) => b.text === a.text);
          expect(new Set(sameWording.map((b) => groupOf.get(b.id))).size).toBe(1);
        }
      }),
    );
  });
});
