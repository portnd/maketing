/** The first non-zero comparison result: chains sort keys without truthiness on numbers. */
export function firstNonZero(...comparisons: readonly number[]): number {
  return comparisons.find((value) => value !== 0) ?? 0;
}
