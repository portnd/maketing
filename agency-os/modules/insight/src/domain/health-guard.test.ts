import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkHealthSegmentation,
  findHealthTerms,
  HEALTH_CONDITION_TERMS,
  HEALTH_REFRAME_HINT,
} from './health-guard.js';

describe('health-condition guard', () => {
  it.each([
    ['คนทำงานที่เป็นโรคนอนไม่หลับ', ['โรค', 'นอนไม่หลับ']],
    ['ผู้ป่วยซึมเศร้าวัยทำงาน', ['ป่วย', 'ซึมเศร้า']],
    ['คุณแม่ตั้งครรภ์', ['ตั้งครรภ์']],
    ['พนักงานออฟฟิศที่มีออฟฟิศซินโดรม', ['ออฟฟิศซินโดรม']],
    ['Office workers with insomnia', ['insomnia']],
    ['Adults diagnosed with Depression', ['diagnosed', 'depression']],
    ['Cancer patients and caregivers', ['patient', 'cancer']],
    ['People with chronic pain', ['chronic pain']],
    ['Women in menopause', ['menopause']],
  ])('refuses %s', (text, terms) => {
    expect(findHealthTerms({ description: text }).terms).toEqual(
      HEALTH_CONDITION_TERMS.filter((term) => terms.includes(term)),
    );
  });

  it('sees through invisible characters, spaces between Thai letters and case', () => {
    expect(findHealthTerms({ name: 'นอน​ไม่หลับ' }).terms).toEqual(['นอนไม่หลับ']);
    expect(findHealthTerms({ name: 'ไ ม เ ก ร น' }).terms).toEqual(['ไมเกรน']);
    expect(findHealthTerms({ name: 'INSOMNIA' }).terms).toEqual(['insomnia']);
    expect(findHealthTerms({ name: 'migraines every week' }).terms).toEqual(['migraine']);
  });

  it.each([
    'คนทำงานที่เครียดสะสมและอยากพักผ่อนอย่างลึก',
    'HR ที่มองหากิจกรรมลดความเครียดให้ทีม',
    'Busy professionals who want deep rest after work',
    'Secure, calm evenings at home',
    'คนที่อยากนอนหลับสบายขึ้นหลังเลิกงาน',
  ])('allows stress and rest framing: %s', (text) => {
    expect(findHealthTerms({ description: text }).terms).toEqual([]);
    expect(checkHealthSegmentation({ description: text })).toBeUndefined();
  });

  it('names the fields that matched, in the order given', () => {
    expect(
      findHealthTerms({ name: 'Calm seekers', description: 'ผู้ป่วยเบาหวาน', cta: 'Insomnia help' }),
    ).toEqual({ terms: ['ป่วย', 'เบาหวาน', 'insomnia'], fields: ['description', 'cta'] });
  });

  it('refuses with a typed conflict, the terms and a reframing hint', () => {
    expect(checkHealthSegmentation({ statement: 'ลูกค้ากลุ่มโรคเครียด' })).toMatchObject({
      code: 'CONFLICT',
      details: {
        reason: 'health_condition_segmentation',
        terms: ['โรค'],
        fields: ['statement'],
        hint: HEALTH_REFRAME_HINT,
      },
    });
  });

  it('finds every listed term wherever it sits in Thai text', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...HEALTH_CONDITION_TERMS),
        fc.constantFrom('กลุ่มคนที่มี', 'ลูกค้า ', ''),
        fc.constantFrom(' ในกรุงเทพ', 'วัยทำงาน', ''),
        (term, before, after) => {
          expect(findHealthTerms({ text: `${before} ${term} ${after}` }).terms).toContain(term);
        },
      ),
    );
  });

  it('keeps every term listed once', () => {
    expect(new Set(HEALTH_CONDITION_TERMS).size).toBe(HEALTH_CONDITION_TERMS.length);
  });
});
