import { z } from 'zod';

/** The API's RFC 9457 problem document (apps/api/src/http/problem.ts). */
const problemSchema = z.object({
  status: z.number().int(),
  code: z.string(),
  requestId: z.string().optional(),
  // A short snake_case reason the API passes on for client errors (e.g. `brief_locked`).
  details: z.object({ reason: z.string().regex(/^[a-z_]{1,64}$/) }).optional(),
});

/** An API call that did not succeed. Its message is safe to log; it carries no response body. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  /** The API's machine reason for a client error, when it gave one. */
  readonly reason: string | undefined;

  constructor(status: number, code: string, requestId: string | undefined, reason?: string) {
    super(`API responded ${String(status)} ${code}`);
    this.name = 'ApiProblem';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.reason = reason;
  }

  /** Builds the problem from a response, tolerating bodies that are not problem documents. */
  static from(response: Response, body: unknown): ApiProblem {
    const parsed = problemSchema.safeParse(body);
    if (parsed.success) {
      return new ApiProblem(
        response.status,
        parsed.data.code,
        parsed.data.requestId,
        parsed.data.details?.reason,
      );
    }
    return new ApiProblem(response.status, 'UNEXPECTED_RESPONSE', undefined);
  }
}

const MESSAGES: Readonly<Record<string, string>> = {
  VALIDATION_FAILED: 'ข้อมูลที่ส่งไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่',
  UNAUTHENTICATED: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่',
  FORBIDDEN: 'คุณไม่มีสิทธิ์ทำรายการนี้',
  NOT_FOUND: 'ไม่พบข้อมูลที่ต้องการ อาจถูกลบไปแล้ว',
  CONFLICT: 'ข้อมูลนี้ถูกเปลี่ยนแปลงหรือมีอยู่แล้ว กรุณารีเฟรชแล้วลองใหม่',
  RATE_LIMITED: 'มีคำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่',
  BUDGET_EXCEEDED: 'งบประมาณการใช้ AI ของ tenant นี้หมดแล้ว',
  CONFIG_INVALID: 'ระบบยังตั้งค่าไม่ครบสำหรับรายการนี้ (เช่น ยังไม่ได้ใส่ key ของโมเดล AI)',
  DEPENDENCY_UNAVAILABLE: 'บริการที่เกี่ยวข้องไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง',
};

const FALLBACK_MESSAGE = 'เกิดข้อผิดพลาดที่ไม่คาดคิด กรุณาลองใหม่อีกครั้ง';

/** A Thai message for the user. Never includes API internals; the request id helps support. */
export function problemMessage(problem: ApiProblem): string {
  const message = MESSAGES[problem.code] ?? FALLBACK_MESSAGE;
  return problem.requestId === undefined ? message : `${message} (รหัสอ้างอิง ${problem.requestId})`;
}
