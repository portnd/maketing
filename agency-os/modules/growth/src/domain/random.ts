/**
 * A seedable source of randomness for the bandit (ENGINEERING_STANDARDS §6: inject `Random`).
 * Draws are reproducible from a seed, so tests are deterministic and a brand sees the same
 * suggestion all week (ADR 0043).
 */
export interface Random {
  /** A number in [0, 1). */
  next(): number;
}

/** mulberry32: a small, fast 32-bit generator; plenty for sampling, never for secrets. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    },
  };
}

/** A 32-bit seed from text (FNV-1a), e.g. a brand id and a week. */
export function seedFrom(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** A standard normal draw (Box–Muller). `1 - next()` is in (0, 1], so the log is finite. */
function normal(random: Random): number {
  const u = 1 - random.next();
  const v = random.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** A Gamma(shape, 1) draw for shape ≥ 1 (Marsaglia and Tsang, 2000). */
function gamma(shape: number, random: Random): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(random);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = 1 - random.next();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

/**
 * A Beta(alpha, beta) draw for alpha, beta ≥ 1 (the bandit's prior is Beta(1, 1) and evidence
 * only adds to it), from two Gamma draws.
 */
export function sampleBeta(alpha: number, beta: number, random: Random): number {
  if (!(alpha >= 1 && beta >= 1)) throw new RangeError('Beta parameters must be at least 1');
  const x = gamma(alpha, random);
  const y = gamma(beta, random);
  return x / (x + y);
}
