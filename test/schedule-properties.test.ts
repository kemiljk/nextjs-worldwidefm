import { expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  getRollingUkWeek,
  parseLondonDateTime,
  formatLondonBroadcastTime,
  UK_WEEK_DAYS,
} from '@/lib/date-utils';
import { getReminderDate } from '@/lib/schedule-reminders';
import { getEpisodeReminderDelay } from '@/lib/episode-reminders';
import {
  formatScheduleRange,
  getVisibleScheduleDays,
  mergeScheduleItems,
} from '@/lib/schedule-days';
import { isCurrentRadioEvent } from '@/lib/radio-event-time';
import type { ScheduleShow } from '@/lib/types/schedule';

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const day = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const instant = fc
  .integer({ min: Date.UTC(2000, 0, 1) / 60000, max: Date.UTC(2040, 0, 1) / 60000 })
  .map(m => new Date(m * 60000));

test('da39c9b, a3439e1 — the rolling window is a bijection of seven consecutive London dates', () => {
  fc.assert(
    fc.property(instant, now => {
      const { orderedDays, dayDates } = getRollingUkWeek(now);
      expect(new Set(orderedDays).size).toBe(7);
      const midnight = Date.parse(day.format(now));
      orderedDays.forEach((weekday, i) => {
        const date = new Date(midnight + i * 86400000);
        expect(dayDates[weekday]).toBe(date.toISOString().slice(0, 10));
        expect(weekday).toBe(UK_WEEK_DAYS[(date.getUTCDay() + 6) % 7]);
      });
    })
  );
});

test('all minutes on both sides of each UK clock change, 2000–2039', () => {
  for (let year = 2000; year < 2040; year++)
    for (const month of [2, 9]) {
      const lastDay = new Date(Date.UTC(year, month + 1, 0));
      const sunday = lastDay.getTime() - lastDay.getUTCDay() * 86400000;
      const date = new Date(sunday).toISOString().slice(0, 10);
      for (let minute = 0; minute < 180; minute++) {
        const wall = sunday + minute * 60000;
        const time = new Date(wall).toISOString().slice(11, 16);
        const actual = parseLondonDateTime(date, time);
        if (month === 2 && minute >= 60 && minute < 120) {
          expect(actual).toBeNull();
        } else {
          const summer = month === 2 ? minute >= 120 : minute < 60;
          expect(actual?.getTime()).toBe(wall - (summer ? 3600000 : 0));
          expect(formatLondonBroadcastTime(actual!)).toBe(time + (summer ? ' [BST]' : ' [GMT]'));
        }
      }
    }
});

test('short shows stay in minutes, with elapsed time preserved across midnight and clock changes', () => {
  fc.assert(
    fc.property(instant, fc.integer({ min: 1, max: 240 }), (start, length) => {
      const date = day.format(start),
        time = clock.format(start);
      const parsed = parseLondonDateTime(date, time)!;
      expect(clock.format(parsed)).toBe(time);
      expect(day.format(parsed)).toBe(date);
      expect(formatScheduleRange(date, time, length, clock)).toBe(
        time + '-' + clock.format(parsed.getTime() + length * 60000)
      );
      expect(getReminderDate(date, time, length)?.getTime()).toBe(
        parsed.getTime() - length * 60000
      );
    })
  );
  expect(formatScheduleRange('2026-11-04', '12:00', 15, clock)).toBe('12:00-12:15');
  expect(formatScheduleRange('2026-03-29', '00:55', 15, clock)).toBe('00:55-02:10');
});

const show: ScheduleShow = {
  name: 'Morning',
  date: '2026-11-02',
  show_day: 'Monday',
  show_time: '09:00',
  duration: 60,
  show_key: 'a',
  event_id: 'a',
  url: '',
  picture: '',
  tags: [],
  hosts: [],
  created_time: '2026-11-01T00:00Z',
};
test('df75bdb — all 128 programme subsets in all seven rolling orders', () => {
  for (let mask = 0; mask < 128; mask++)
    for (let first = 0; first < 7; first++) {
      const days = UK_WEEK_DAYS.slice(first).concat(UK_WEEK_DAYS.slice(0, first));
      const entries = UK_WEEK_DAYS.filter((_, i) => mask & (1 << i)).map(show_day => ({
        ...show,
        show_day,
      }));
      expect(getVisibleScheduleDays(entries, days)).toEqual(
        days.filter(
          d =>
            ['Tuesday', 'Wednesday', 'Thursday', 'Friday'].includes(d) ||
            entries.some(e => e.show_day === d)
        )
      );
    }
});

test('73a7f16 — newest episode wins a slot regardless of order, zero padding or manual override', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.integer({ min: 1, max: 99999 }), { minLength: 1, maxLength: 25 }),
      versions => {
        const episodes = versions.map((v, i) => ({
          ...show,
          show_time: i % 2 ? '09:00' : '9:00',
          event_id: String(v),
          show_key: String(v),
          modified_time: new Date(v).toISOString(),
        }));
        const newest = String(Math.max(...versions));
        for (const order of [episodes, episodes.toReversed()]) {
          expect(mergeScheduleItems([], order).map(e => e.event_id)).toEqual([newest]);
          expect(mergeScheduleItems([show], order)).toEqual([show]);
        }
      }
    )
  );
});

test('a placeholder covers exactly the half-open interval on its scheduled date', () => {
  const placeholder = { ...show, isPlaceholder: true, show_key: 'p', event_id: 'p' };
  for (let m = 0; m < 1440; m++) {
    const show_time = new Date(m * 60000).toISOString().slice(11, 16);
    expect(mergeScheduleItems([placeholder], [{ ...show, show_time }]).includes(placeholder)).toBe(
      m < 540 || m >= 600
    );
  }
});

test('cfa4e06 — start inclusive, end exclusive, no timer past the browser limit', () => {
  fc.assert(
    fc.property(
      instant,
      fc.integer({ min: 1, max: 1440 }),
      fc.integer({ min: -3000000000, max: 86400000 }),
      (start, mins, delta) => {
        const t = start.getTime(),
          end = t + mins * 60000;
        const event = { startTime: start.toISOString(), endTime: new Date(end).toISOString() };
        for (const now of [t - 1, t, t + delta, end - 1, end]) {
          expect(isCurrentRadioEvent(event, now)).toBe(now >= t && now < end);
          const delay = t - now - 600000;
          expect(getEpisodeReminderDelay(t, now)).toBe(
            now >= t || delay > 2147483647 ? null : Math.max(0, delay)
          );
        }
      }
    )
  );
});
