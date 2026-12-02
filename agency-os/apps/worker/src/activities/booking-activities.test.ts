import type { ReminderService } from '@agency-os/booking';
import { describe, expect, it, vi } from 'vitest';
import { createBookingActivities } from './booking-activities.js';

describe('booking activities', () => {
  it('records due reminders in batches of the configured size', async () => {
    const recordDueReminders = vi.fn(() => Promise.resolve({ scanned: 3, recorded: 2 }));
    const reminders: ReminderService = { recordDueReminders };
    const activities = createBookingActivities({ reminders, batchSize: 250 });
    expect(await activities.recordDueBookingReminders()).toEqual({ scanned: 3, recorded: 2 });
    expect(recordDueReminders).toHaveBeenCalledWith(250);
  });

  it('lets failures reach Temporal, which retries the activity', async () => {
    const boom = new Error('database unavailable');
    const reminders: ReminderService = { recordDueReminders: () => Promise.reject(boom) };
    const activities = createBookingActivities({ reminders, batchSize: 1 });
    await expect(activities.recordDueBookingReminders()).rejects.toBe(boom);
  });
});
