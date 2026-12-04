import { describe, expect, it } from 'vitest';
import { CONTENT_GOALS } from '../server/actions/content-inputs';
import { LANDING_PAGE_KEYS } from '../server/actions/growth-inputs';
import { contentGoalLabel, findingKindLabel } from './content-labels';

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
});
