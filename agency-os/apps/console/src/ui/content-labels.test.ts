import { describe, expect, it } from 'vitest';
import { CONTENT_GOALS } from '../server/actions/content-inputs';
import { LANDING_PAGE_KEYS } from '../server/actions/growth-inputs';
import { ORDER_BASES, ORDER_STYLES } from '../server/actions/content-inputs';
import {
  basisLabel,
  basisShort,
  contentGoalLabel,
  findingKindLabel,
  styleLabel,
  styleName,
  TEMPLATE_HINT,
} from './content-labels';

const thai = /[฀-๿]/;

describe('content labels (ADR 0049)', () => {
  it('pins the closed conversion set the API accepts as a goal', () => {
    expect(CONTENT_GOALS).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'b2b_quote',
      'phone_call',
      'form_lead',
      'purchase',
      'awareness',
    ]);
    expect(LANDING_PAGE_KEYS).toEqual([
      'default',
      ...CONTENT_GOALS.filter((goal) => goal !== 'awareness'),
    ]);
  });

  it('names every goal in Thai', () => {
    for (const goal of CONTENT_GOALS) expect(contentGoalLabel(goal)).toMatch(thai);
    expect(contentGoalLabel('quote_request')).toBe('ขอใบเสนอราคา');
    expect(contentGoalLabel('purchase')).toBe('สั่งซื้อ');
  });

  it('names the claim-pack finding kinds in Thai', () => {
    expect(findingKindLabel('pack_claim')).toBe('คำกล่าวอ้างที่กฎของธุรกิจนี้ห้าม');
    expect(findingKindLabel('unframed_estimate')).toBe('ตัวเลขประหยัด/คืนทุนที่ไม่ได้บอกว่าเป็นค่าประมาณ');
  });

  it('names the styles in English with the Thai, and shows an unknown one as it is', () => {
    // All nine, the default first, with the same names as modules/content PRODUCTION_STYLES.
    expect(ORDER_STYLES.map(styleLabel)).toEqual([
      'Cutout Poster (โปสเตอร์ตัดแปะ)',
      'Doodle Room (ห้องวาดมือ)',
      'Cover Story (ปกนิตยสาร)',
      'Swatch Deck (การ์ดเฉดสี)',
      'Photo Pinboard (บอร์ดรูปโพลารอยด์)',
      'Grid Reveal (ตารางเปิดทีละช่อง)',
      'Type Beat (ตัวหนังสือตามจังหวะ)',
      'Chat Bubble (แชทกับร้าน)',
      'Film Strip (แถบฟิล์ม)',
    ]);
    expect(ORDER_STYLES[0]).toBe('cutout-poster');
    expect(styleName('cutout-poster')).toBe('Cutout Poster');
    expect(styleName('film-strip')).toBe('Film Strip');
    for (const style of ORDER_STYLES) {
      expect(styleLabel(style).startsWith(`${styleName(style)} (`)).toBe(true);
      expect(styleLabel(style)).toMatch(thai);
      // Nothing here is called a theme (the founder's words: style, brand kit, template).
      expect(styleLabel(style)).not.toMatch(/ธีม|theme/i);
    }
    expect(styleLabel('new-style')).toBe('new-style');
    expect(styleName('new-style')).toBe('new-style');
  });

  it('names what a piece starts from in Thai, in full on the choice and short in a status', () => {
    expect(ORDER_BASES).toEqual(['template', 'new']);
    expect(ORDER_BASES.map(basisLabel)).toEqual(['แม่แบบ', 'สร้างใหม่ทั้งหมด']);
    expect(ORDER_BASES.map(basisShort)).toEqual(['จากแม่แบบ', 'สร้างใหม่']);
    expect(TEMPLATE_HINT).toBe('ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่');
    // Nothing here is called a theme (the founder's words: style, brand kit, template).
    expect(ORDER_BASES.map(basisLabel).join(' ')).not.toMatch(/ธีม|theme/i);
    expect(basisLabel('scratch')).toBe('scratch');
    expect(basisShort('scratch')).toBe('scratch');
  });
});
