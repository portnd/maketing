import { setTimeout as sleep } from 'node:timers/promises';
import type { Pause } from '../application/production-ports.js';

/** A real wait that ends early, with false, when the caller went away (its only rejection). */
export const timerPause: Pause = (ms, signal) => sleep(ms, true, { signal }).catch(() => false);
