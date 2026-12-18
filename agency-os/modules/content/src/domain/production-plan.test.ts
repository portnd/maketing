import { describe, expect, it } from 'vitest';
import {
  createPlan,
  groundsAlike,
  keptLookOf,
  LOOK_PARTS,
  type LookPart,
  MAX_PLAN_FORMAT_CHARS,
  MAX_PLAN_IDEA_CHARS,
  MAX_PLAN_LINES,
  type PieceLook,
  type ProductionPlan,
} from './production-plan.js';

const LOOK: PieceLook = {
  ground: '#fbe571',
  typeface: 'Martian Mono',
  motion: 'prints line by line',
  opening: 'a receipt',
};
const PLAN: ProductionPlan = {
  format: 'thing from life',
  message: 'สีเจล 750 ไม่มีบวกเพิ่ม',
  idea: 'ใบเสร็จที่พิมพ์ออกมาแล้วหยุดที่ 750',
  rejected: ['ปฏิทิน: ซ้ำกับงานเดิม', 'กล่องของขวัญ: ใช้ไปแล้ว'],
  look: LOOK,
  material: ['pictures/hand.jpg, the shop'],
  facts: [{ says: '750 บาท', source: 'brand profile v3' }],
};
const OTHER: PieceLook = {
  ground: '#3c81e4',
  typeface: 'Unbounded',
  motion: 'one circle turns',
  opening: 'a clock',
};
const outcome = (
  plan: Partial<ProductionPlan>,
  earlier: readonly PieceLook[] = [],
  kept: readonly LookPart[] = [],
) => {
  const created = createPlan({ ...PLAN, ...plan }, earlier, kept);
  if (created.ok) return 'ok';
  const { code, details } = created.error;
  return [code, details?.['reason'], details?.['field']];
};

describe('createPlan', () => {
  it('keeps a whole plan, tidied', () => {
    const padded = {
      ...PLAN,
      message: ` ${PLAN.message} `,
      rejected: PLAN.rejected.map((line) => ` ${line} `),
      format: ' Thing From Life ',
      look: { ...LOOK, ground: ' #FBE571 ', typeface: ' Martian Mono ' },
    };
    expect(createPlan(padded, [OTHER])).toEqual({ ok: true, value: PLAN });
  });

  it.each([
    ['format', { format: ' ' }],
    ['format', { format: 'x'.repeat(MAX_PLAN_FORMAT_CHARS + 1) }],
    ['message', { message: ' ' }],
    ['idea', { idea: '' }],
    ['idea', { idea: 'x'.repeat(MAX_PLAN_IDEA_CHARS + 1) }],
    ['rejected', { rejected: ['only one'] }],
    ['rejected', { rejected: ['one', ' '] }],
    ['material', { material: [] }],
    ['material', { material: Array.from({ length: MAX_PLAN_LINES + 1 }, () => 'x') }],
    ['facts', { facts: [{ says: '750', source: ' ' }] }],
    ['look.ground', { look: { ...LOOK, ground: 'yellow' } }],
    ['look.motion', { look: { ...LOOK, motion: ' ' } }],
  ] as const)('asks for %s when it is missing or too long', (field, change) => {
    expect(outcome(change)).toEqual(['VALIDATION_FAILED', 'plan_incomplete', field]);
  });

  it('lets a piece state no fact', () => {
    expect(outcome({ facts: [] })).toBe('ok');
  });

  it.each(LOOK_PARTS)('lets a piece share its %s with an earlier one', (part) => {
    expect(outcome({}, [{ ...OTHER, [part]: LOOK[part].toUpperCase() }])).toBe('ok');
  });

  it('lets a piece share two parts, and refuses one that shares most of its look', () => {
    const two = { ...OTHER, ground: LOOK.ground, typeface: LOOK.typeface };
    expect(outcome({}, [two])).toBe('ok');
    expect(outcome({}, [{ ...two, motion: LOOK.motion.toUpperCase() }])).toEqual([
      'CONFLICT',
      'look_repeats',
      'look',
    ]);
  });
});

describe('a brand with a locked look', () => {
  const kept = ['ground', 'typeface'] as const;
  const locked = { ...OTHER, ground: LOOK.ground, typeface: LOOK.typeface };

  it('keeps its ground and typeface on every piece and varies the rest', () => {
    expect(outcome({}, [{ ...locked, motion: LOOK.motion }], kept)).toBe('ok');
    expect(outcome({}, [locked, locked], kept)).toBe('ok');
  });

  it('still refuses a piece whose every free part repeats', () => {
    expect(outcome({}, [{ ...locked, motion: LOOK.motion, opening: LOOK.opening }], kept)).toEqual([
      'CONFLICT',
      'look_repeats',
      'look',
    ]);
  });

  it('compares nothing when the brand keeps every part', () => {
    expect(outcome({}, [LOOK], LOOK_PARTS)).toBe('ok');
  });

  it.each([
    ['{"look":{"kept":["ground","typeface","song"]}}', ['ground', 'typeface']],
    ['{"look":{"kept":"ground"}}', []],
    ['{"hero":"nails"}', []],
    ['not json', []],
    ['null', []],
  ])('reads the kept parts from brand.json %s', (text, parts) => {
    expect(keptLookOf(text)).toEqual(parts);
  });
});

describe('groundsAlike', () => {
  it.each([
    ['#fbe571', '#f8e05f', true],
    ['#ff0010', '#ff1000', true],
    ['#ffffff', '#f7f3ee', true],
    ['#111111', '#cfc9c0', false],
    ['#fbe571', '#ec695c', false],
    ['#89ddfa', '#0b3a5c', false],
    ['#777777', '#3c81e4', false],
  ])('%s beside %s: %s', (one, other, alike) => {
    expect(groundsAlike(one, other)).toBe(alike);
    expect(groundsAlike(other, one)).toBe(alike);
  });
});
