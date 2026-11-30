import { setTimeout as sleep } from 'node:timers/promises';
import type { OutboxRelay, RelayReport } from './outbox-relay.js';

export interface RelayLoopLogger {
  error(fields: Record<string, unknown>, message: string): void;
}

export interface RelayLoopOptions {
  /** Pause between polls when the queue is drained. */
  readonly idleIntervalMs: number;
  /** Pause after an iteration fails (database unreachable, …). */
  readonly errorBackoffMs: number;
  readonly signal: AbortSignal;
  readonly logger: RelayLoopLogger;
  /** Observes each completed iteration (metrics, tests). */
  readonly onReport?: (report: RelayReport) => void;
}

/**
 * Polls until `signal` aborts. A full batch means more work is waiting, so the
 * next iteration starts immediately; otherwise the loop idles. A failed
 * iteration is logged and retried — the loop itself never dies.
 */
export async function runRelayLoop(relay: OutboxRelay, options: RelayLoopOptions): Promise<void> {
  while (!options.signal.aborted) {
    let pause: number;
    try {
      const report = await relay.runOnce();
      options.onReport?.(report);
      pause = report.claimed >= relay.batchSize ? 0 : options.idleIntervalMs;
    } catch (error) {
      options.logger.error({ err: error }, 'outbox relay iteration failed');
      pause = options.errorBackoffMs;
    }
    if (pause > 0) {
      await sleep(pause, undefined, { signal: options.signal }).catch(() => undefined);
    }
  }
}
