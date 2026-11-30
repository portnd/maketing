const REDACTED = '[REDACTED]';

/**
 * Wraps a sensitive value so it cannot leak through logging, string
 * interpolation, JSON serialisation or `util.inspect`. Read it with `reveal()`
 * at the single point where it is actually needed.
 */
export class Secret<T = string> {
  readonly #value: T;

  constructor(value: T) {
    this.#value = value;
  }

  reveal(): T {
    return this.#value;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return REDACTED;
  }
}
