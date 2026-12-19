import { describe, expect, it } from 'vitest';
import {
  barLength,
  changeLook,
  channelName,
  CLIENT_METRIC,
  tileColumns,
  upIsGood,
  worthShowing,
} from './report-look';

describe('report-look', () => {
  it('names every figure plainly, with a line on what it counts', () => {
    for (const words of Object.values(CLIENT_METRIC)) {
      expect(words.label.length).toBeGreaterThan(0);
      expect(words.about.length).toBeGreaterThan(0);
    }
    expect(CLIENT_METRIC.sessions.label).toBe('คนเข้าเว็บ');
  });

  it('counts more as good news, except money spent on ads', () => {
    expect(upIsGood('sessions')).toBe(true);
    expect(upIsGood('meta_spend')).toBeUndefined();
  });

  it('says a change with its arrow, its word and whether it is good news', () => {
    expect(changeLook(41.8, true)).toEqual({ way: 'up', word: 'เพิ่มขึ้น', tone: 'ok' });
    expect(changeLook(-14.3, true)).toEqual({ way: 'down', word: 'ลดลง', tone: 'bad' });
    expect(changeLook(12, undefined)).toEqual({ way: 'up', word: 'เพิ่มขึ้น', tone: 'plain' });
    expect(changeLook(0, true)).toEqual({ way: 'flat', word: 'เท่าเดิม', tone: 'plain' });
    expect(changeLook(undefined, true).tone).toBe('plain');
  });

  it('leaves off a figure that has been zero all along', () => {
    expect(worthShowing({ thisWeek: 0, lastWeek: 0, fourWeekAverage: 0 })).toBe(false);
    expect(worthShowing({ thisWeek: 0, lastWeek: 3, fourWeekAverage: 1 })).toBe(true);
  });

  it("names GA4's channels in Thai and keeps any other name", () => {
    expect(channelName('Organic Social')).toBe('โซเชียล (ไม่ใช่โฆษณา)');
    expect(channelName('LINE OA')).toBe('LINE OA');
  });

  it('draws bars against the longest, never hiding a real value', () => {
    expect(barLength(518, 518)).toBe(100);
    expect(barLength(126, 518)).toBe(24);
    expect(barLength(1, 10_000)).toBe(2);
    expect(barLength(0, 518)).toBe(0);
    expect(barLength(5, 0)).toBe(0);
  });

  it('fills the last row of tiles as fully as it can', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(tileColumns)).toEqual([3, 3, 3, 4, 3, 3, 4, 4]);
  });
});
