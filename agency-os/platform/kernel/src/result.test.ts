import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { andThen, err, expectOk, map, mapErr, ok, type Result } from './result.js';

/** Widens a literal Ok/Err to the full union, as values arrive in real call sites. */
const asResult = <T, E>(result: Result<T, E>): Result<T, E> => result;

const anyResult = fc.oneof(
  fc.integer().map((n): Result<number, string> => ok(n)),
  fc.string().map((s): Result<number, string> => err(s)),
);

describe('ok / err', () => {
  it('builds a success value', () => {
    expect(ok(42)).toEqual({ ok: true, value: 42 });
  });

  it('builds a failure value', () => {
    expect(err('boom')).toEqual({ ok: false, error: 'boom' });
  });
});

describe('map', () => {
  it('transforms the value of a success', () => {
    expect(map(ok(2), (n) => n * 3)).toEqual(ok(6));
  });

  it('passes a failure through untouched without calling the mapper', () => {
    const failure = asResult<number, string>(err('nope'));
    let called = false;
    const mapped = map(failure, (n) => {
      called = true;
      return n + 1;
    });
    expect(mapped).toBe(failure);
    expect(called).toBe(false);
  });

  it('obeys the functor identity law', () => {
    fc.assert(
      fc.property(anyResult, (r) => {
        expect(map(r, (x) => x)).toEqual(r);
      }),
    );
  });

  it('obeys the functor composition law', () => {
    const f = (x: number): number => x + 1;
    const g = (x: number): number => x * 2;
    fc.assert(
      fc.property(anyResult, (r) => {
        expect(map(map(r, f), g)).toEqual(map(r, (x) => g(f(x))));
      }),
    );
  });
});

describe('mapErr', () => {
  it('transforms the error of a failure', () => {
    expect(mapErr(err('a'), (e) => `${e}!`)).toEqual(err('a!'));
  });

  it('passes a success through untouched', () => {
    const success = asResult<number, string>(ok(1));
    expect(mapErr(success, (e) => e.length)).toBe(success);
  });
});

describe('expectOk', () => {
  it('returns the value of a success', () => {
    expect(expectOk(ok(7))).toBe(7);
  });

  it('throws the error of a failure', () => {
    const failure = new Error('invariant broken');
    expect(() => expectOk(err(failure))).toThrow(failure);
  });
});

describe('andThen', () => {
  const half = (n: number): Result<number, string> => (n % 2 === 0 ? ok(n / 2) : err('odd'));

  it('chains a successful computation', () => {
    expect(andThen(ok(8), half)).toEqual(ok(4));
  });

  it('returns the failure produced by the next step', () => {
    expect(andThen(ok(3), half)).toEqual(err('odd'));
  });

  it('short-circuits on an existing failure', () => {
    const failure = asResult<number, string>(err('earlier'));
    expect(andThen(failure, half)).toBe(failure);
  });

  it('obeys the monad left-identity law', () => {
    fc.assert(
      fc.property(fc.integer(), (n) => {
        expect(andThen(ok(n), half)).toEqual(half(n));
      }),
    );
  });
});
