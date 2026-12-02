import type { Clock, IdGenerator } from '@agency-os/kernel';
import { dueReminder, REMINDER_HORIZON_MS } from '../domain/reminders.js';
import type { BookingUnitOfWork, ReminderScanner } from './ports.js';

export interface ReminderRun {
  /** Confirmed sessions starting within the next 24 hours that were looked at. */
  readonly scanned: number;
  /** Reminders newly recorded (each published as `booking.reminder_due`). */
  readonly recorded: number;
}

/**
 * Records the reminders that are due (ACTION_PLAN §8.4) and publishes each once as an outbox
 * event, `booking.reminder_due`, with ids only. Sending the message (LINE) is the Conversation
 * Engine's job: this is the seam. Safe to run as often as wanted: a reminder is unique per
 * booking, kind and session start, so a second run (or a second worker) records nothing new, and
 * a rescheduled booking gets reminders for its new time.
 */
export interface ReminderService {
  recordDueReminders(limit: number): Promise<ReminderRun>;
}

export function createReminderService(deps: {
  readonly scanner: ReminderScanner;
  readonly uow: BookingUnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): ReminderService {
  return {
    async recordDueReminders(limit) {
      const now = deps.clock.now();
      const candidates = await deps.scanner.listConfirmedStarting(
        { start: now, end: new Date(now.getTime() + REMINDER_HORIZON_MS) },
        limit,
      );
      let recorded = 0;
      for (const candidate of candidates) {
        const due = dueReminder(candidate.startsAt, now);
        if (due === undefined) continue;
        const added = await deps.uow.run(candidate.tenantId, async (tx) => {
          // Re-read in the tenant's scope: it may have been cancelled or moved since the scan.
          const booking = await tx.reminders.lockConfirmedBooking(
            candidate.tenantId,
            candidate.bookingId,
            candidate.startsAt,
          );
          if (booking === undefined) return false;
          const fresh = await tx.reminders.recordReminder(candidate.tenantId, {
            id: deps.ids.next(),
            bookingId: candidate.bookingId,
            kind: due.kind,
            sessionStartsAt: candidate.startsAt,
            dueAt: due.dueAt,
            recordedAt: now,
          });
          if (!fresh) return false;
          await tx.effects.publish({
            aggregateType: 'booking',
            aggregateId: candidate.bookingId,
            eventType: 'booking.reminder_due',
            payload: { bookingId: candidate.bookingId, brandId: booking.brandId, kind: due.kind },
            occurredAt: now,
          });
          return true;
        });
        if (added) recorded += 1;
      }
      return { scanned: candidates.length, recorded };
    },
  };
}
