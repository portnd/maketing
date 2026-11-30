import type { Clock } from '@agency-os/kernel';

/** A clock that only moves when the test says so. */
export class ManualClock implements Clock {
  #current: number;

  constructor(start: Date | string) {
    this.#current = toEpoch(start);
  }

  now(): Date {
    return new Date(this.#current);
  }

  set(to: Date | string): void {
    this.#current = toEpoch(to);
  }

  advance(milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) {
      throw new RangeError('ManualClock can only move forward by a finite amount');
    }
    this.#current += milliseconds;
  }
}

function toEpoch(value: Date | string): number {
  const epoch = (typeof value === 'string' ? new Date(value) : value).getTime();
  if (Number.isNaN(epoch)) {
    throw new RangeError(`Invalid date: ${String(value)}`);
  }
  return epoch;
}
