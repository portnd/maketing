/** Source of the current time. Inject it; never read the wall clock in domain code. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  // eslint-disable-next-line no-restricted-syntax -- the single sanctioned wall-clock read
  now: () => new Date(),
};
