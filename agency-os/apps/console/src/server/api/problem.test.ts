import { describe, expect, it } from 'vitest';
import { ApiProblem, problemMessage } from './problem';

describe('ApiProblem', () => {
  it('reads code and request id from a problem document', () => {
    const problem = ApiProblem.from(new Response(null, { status: 409 }), {
      status: 409,
      code: 'CONFLICT',
      requestId: 'r-1',
      title: 'ignored',
    });
    expect(problem).toMatchObject({ status: 409, code: 'CONFLICT', requestId: 'r-1' });
    expect(problem.message).toBe('API responded 409 CONFLICT');
    expect(problem.reason).toBeUndefined();
    expect(
      ApiProblem.from(new Response(null, { status: 409 }), {
        status: 409,
        code: 'CONFLICT',
        details: { reason: 'brief_locked' },
      }).reason,
    ).toBe('brief_locked');
    expect(problem.name).toBe('ApiProblem');
  });

  it.each([undefined, 'text', { code: 1 }])(
    'tolerates a body that is not a problem (%j)',
    (body) => {
      expect(ApiProblem.from(new Response(null, { status: 500 }), body)).toMatchObject({
        status: 500,
        code: 'UNEXPECTED_RESPONSE',
        requestId: undefined,
      });
    },
  );
});

describe('problemMessage', () => {
  it.each([
    ['FORBIDDEN', 'คุณไม่มีสิทธิ์ทำรายการนี้'],
    ['CONFIG_INVALID', 'ระบบยังตั้งค่าไม่ครบ'],
    ['RATE_LIMITED', 'มีคำขอมากเกินไป'],
  ])('explains %s in Thai', (code, expected) => {
    expect(problemMessage(new ApiProblem(400, code, undefined))).toContain(expected);
  });

  it('adds the request id so support can find the server log', () => {
    expect(problemMessage(new ApiProblem(403, 'FORBIDDEN', 'req-9'))).toBe(
      'คุณไม่มีสิทธิ์ทำรายการนี้ (รหัสอ้างอิง req-9)',
    );
  });

  it('falls back to a generic message for unknown codes, never echoing them', () => {
    const message = problemMessage(new ApiProblem(500, 'SOMETHING_INTERNAL', undefined));
    expect(message).toBe('เกิดข้อผิดพลาดที่ไม่คาดคิด กรุณาลองใหม่อีกครั้ง');
    expect(message).not.toContain('SOMETHING_INTERNAL');
  });
});
