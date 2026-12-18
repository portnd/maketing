import { describe, expect, it } from 'vitest';
import {
  createPlan,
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
const outcome = (plan: Partial<ProductionPlan>) => {
  const created = createPlan({ ...PLAN, ...plan });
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
    expect(createPlan(padded)).toEqual({ ok: true, value: PLAN });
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
});
