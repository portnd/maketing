import { describe, expect, it } from 'vitest';
import { approvalKindLabel, approvalOpenLabel, approvalTitle } from './approval-links';

describe('what the approvals queue calls a request', () => {
  it('uses the name the request carries', () => {
    expect(approvalTitle({ kind: 'content.review', payload: { title: 'Hello Nails' } })).toBe(
      'Hello Nails',
    );
  });

  it.each([{}, { title: '  ' }, { title: 7 }])('falls back to its kind for %j', (payload) => {
    expect(approvalTitle({ kind: 'content.review', payload })).toBe('ตรวจคอนเทนต์');
  });

  it('shows a kind it does not know as sent, with a plain link', () => {
    expect(approvalKindLabel('x.y')).toBe('x.y');
    expect(approvalOpenLabel('x.y')).toBe('เปิดดูและตัดสิน');
    expect(approvalOpenLabel('media.budget_proposal')).toBe('เปิดข้อเสนอพร้อมตัวเลข');
  });
});
