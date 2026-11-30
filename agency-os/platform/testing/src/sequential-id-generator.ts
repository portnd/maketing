import type { Id, IdGenerator } from '@agency-os/kernel';

const MAX_SEQUENCE = 2 ** 48 - 1;

/**
 * Deterministic, sortable, valid version-7 UUIDs: 00000000-0000-7000-8000-000000000001, …
 * Makes snapshots and assertions on generated ids stable.
 */
export class SequentialIdGenerator implements IdGenerator {
  #sequence: number;

  constructor(start = 1) {
    if (!Number.isInteger(start) || start < 1 || start > MAX_SEQUENCE) {
      throw new RangeError(`start must be an integer between 1 and ${String(MAX_SEQUENCE)}`);
    }
    this.#sequence = start;
  }

  next<B extends string>(): Id<B> {
    if (this.#sequence > MAX_SEQUENCE) {
      throw new RangeError('SequentialIdGenerator exhausted');
    }
    const suffix = this.#sequence.toString(16).padStart(12, '0');
    this.#sequence += 1;
    return `00000000-0000-7000-8000-${suffix}` as Id<B>;
  }
}
