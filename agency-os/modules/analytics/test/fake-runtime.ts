import type { AgentCall, AgentObjectResult, AgentRuntime } from '@agency-os/agent-runtime';
import { ok, type AppError, type Result } from '@agency-os/kernel';
import type { z } from 'zod';

/** Records calls and returns a scripted structured result; never calls a model. */
export class FakeRuntime<T> implements AgentRuntime {
  calls: AgentCall[] = [];
  schemas: unknown[] = [];
  next: Result<AgentObjectResult<T>, AppError>;
  /** Answers for the next calls, in order; `next` answers once the script runs out. */
  script: Result<AgentObjectResult<T>, AppError>[] = [];

  constructor(value: T) {
    this.next = ok({ callId: 'call-1', model: 'claude-test', costMicros: 900n, usage: [], value });
  }

  generateText(): never {
    throw new Error('not used');
  }

  generateObject<S extends z.ZodType>(call: AgentCall, schema: S) {
    this.calls.push(call);
    this.schemas.push(schema);
    const answer = this.script.shift() ?? this.next;
    return Promise.resolve(answer as unknown as Result<AgentObjectResult<z.output<S>>, AppError>);
  }
}
