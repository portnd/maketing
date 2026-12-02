import { describe, expect, it } from 'vitest';
import type { Booking } from '../api/client';
import { bookingListView, bookingsByDay, newBookingQuery } from './view';

// 2026-12-09 22:00 in Bangkok (a Wednesday).
const NOW = new Date('2026-12-09T15:00:00Z');
const S = '01938f3e-0000-7000-8000-000000000001';

describe('bookingListView', () => {
  it('shows today in Bangkok by default, one day', () => {
    expect(bookingListView({}, NOW)).toEqual({
      view: 'day',
      firstDay: '2026-12-09',
      days: ['2026-12-09'],
      range: { from: '2026-12-09T00:00:00+07:00', to: '2026-12-10T00:00:00+07:00' },
      previous: '2026-12-08',
      next: '2026-12-10',
    });
  });

  it('shows the Monday-to-Sunday week of the given date', () => {
    const week = bookingListView({ date: '2026-12-13', view: 'week' }, NOW);
    expect(week.firstDay).toBe('2026-12-07');
    expect(week.days).toHaveLength(7);
    expect(week.range).toEqual({
      from: '2026-12-07T00:00:00+07:00',
      to: '2026-12-14T00:00:00+07:00',
    });
    expect([week.previous, week.next]).toEqual(['2026-11-30', '2026-12-14']);
  });

  it('falls back on malformed or repeated parameters', () => {
    expect(bookingListView({ date: '2026-02-30', view: 'month' }, NOW)).toMatchObject({
      view: 'day',
      firstDay: '2026-12-09',
    });
    expect(bookingListView({ date: ['2026-12-01', '2026-12-02'] }, NOW).firstDay).toBe(
      '2026-12-09',
    );
  });
});

describe('bookingsByDay', () => {
  const booking = (id: string, startsAt: string) => ({ id, startsAt }) as Booking;

  it('groups by the Bangkok date in start order, and drops days not shown', () => {
    const grouped = bookingsByDay(
      ['2026-12-07', '2026-12-08'],
      [
        booking('late', '2026-12-07T10:00:00.000Z'),
        booking('early', '2026-12-07T02:00:00.000Z'),
        // 00:30 on the 8th in Bangkok.
        booking('next-day', '2026-12-07T17:30:00.000Z'),
        booking('outside', '2026-12-20T02:00:00.000Z'),
      ],
    );
    expect(grouped.get('2026-12-07')?.map((b) => b.id)).toEqual(['early', 'late']);
    expect(grouped.get('2026-12-08')?.map((b) => b.id)).toEqual(['next-day']);
    expect([...grouped.keys()]).toEqual(['2026-12-07', '2026-12-08']);
  });
});

describe('newBookingQuery', () => {
  it('keeps well-formed ids and dates only', () => {
    expect(
      newBookingQuery({ serviceId: S.toUpperCase(), areaId: S, date: '2026-12-11' }, NOW),
    ).toEqual({ serviceId: S, areaId: S, date: '2026-12-11' });
    expect(newBookingQuery({ serviceId: 'x', areaId: ['a', 'b'], date: 'soon' }, NOW)).toEqual({
      date: '2026-12-09',
    });
  });
});
