import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HabitInput } from '../../shared/ipc';
import { runMigrations } from '../db/migrate';
import { toggleLog } from '../db/repositories/habitLogs';
import { archiveHabit, createHabit, updateHabit } from '../db/repositories/habits';
import { updateAppSettings } from '../db/repositories/settings';
import { checkReminders, nextReminderAt } from '../reminderCheck';
import { startReminderTimer, type ReminderTimer } from '../reminderTimer';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const habit = (name: string, reminderTime: string | null, more: Partial<HabitInput> = {}): HabitInput => ({
  name,
  color: '#A0674B',
  frequency: 'daily',
  reminderTime,
  ...more,
});

let db: Database.Database;
let timer: ReminderTimer;
let shown: string[];
let checks: number;

function start() {
  timer = startReminderTimer(
    () => {
      checks += 1;
      const now = new Date();
      const time = `${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      for (const notice of checkReminders(db)) shown.push(`${time} ${notice.title}`);
    },
    (now) => nextReminderAt(db, now),
  );
}

beforeEach(() => {
  // Wednesday 11 March 2026, 8:00 AM.
  vi.useFakeTimers({ now: new Date(2026, 2, 11, 8) });
  db = new Database(':memory:');
  runMigrations(db, path.resolve(__dirname, '../../../migrations'));
  shown = [];
  checks = 0;
});
afterEach(() => {
  timer.stop();
  vi.useRealTimers();
});

describe('startReminderTimer', () => {
  it('shows each reminder in its minute, once a day, over several days', () => {
    createHabit(db, habit('Gym', '18:00'));
    createHabit(db, habit('Early', '00:00'));
    createHabit(db, habit('Late', '23:59'));
    createHabit(db, habit('Thursday', '18:30', { frequency: 'weekdays', weekdays: [4] }));
    start();
    vi.advanceTimersByTime(48 * HOUR);
    expect(shown).toEqual([
      '11 18:00 Gym',
      '11 23:59 Late',
      '12 00:00 Early',
      '12 18:00 Gym',
      '12 18:30 Thursday',
      '12 23:59 Late',
      '13 00:00 Early',
    ]);
    // Every 30 seconds would be 5,760.
    expect(checks).toBeLessThan(120);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('follows changes to habits, ticks and settings', () => {
    const gym = createHabit(db, habit('Gym', '18:00'));
    start();
    const change = (action: () => void) => {
      action();
      timer.recheck();
    };

    change(() => createHabit(db, habit('New', '08:05')));
    vi.advanceTimersByTime(5 * MINUTE);
    expect(shown).toEqual(['11 08:05 New']);

    change(() => updateHabit(db, gym.id, habit('Gym', '08:10')));
    vi.advanceTimersByTime(5 * MINUTE);
    expect(shown).toEqual(['11 08:05 New', '11 08:10 Gym']);

    // Ticked first, then unticked after its time: it's due again, so it's shown.
    const read = createHabit(db, habit('Read', '08:20'));
    change(() => toggleLog(db, read.id, '2026-03-11'));
    vi.advanceTimersByTime(15 * MINUTE);
    expect(shown).toHaveLength(2);
    change(() => toggleLog(db, read.id, '2026-03-11'));
    expect(shown.at(-1)).toBe('11 08:25 Read');

    change(() => updateAppSettings(db, { habitNotifications: false }));
    expect(vi.getTimerCount()).toBe(0);
    createHabit(db, habit('Off', '09:00'));
    vi.advanceTimersByTime(HOUR);
    change(() => updateAppSettings(db, { habitNotifications: true }));
    expect(shown.at(-1)).toBe('11 09:25 Off');

    change(() => archiveHabit(db, gym.id));
    expect(vi.getTimerCount()).toBe(1);
    expect(shown).toHaveLength(4);
  });

  it('after sleep: shows what came due meanwhile, once', () => {
    createHabit(db, habit('Gym', '18:00'));
    start();
    // Timers stand still while the computer sleeps, but the clock doesn't.
    vi.setSystemTime(new Date(2026, 2, 11, 18, 20));
    timer.recheck();
    timer.recheck();
    expect(shown).toEqual(['11 18:20 Gym']);
  });

  it('the clock is moved forward: still shown within the hour', () => {
    createHabit(db, habit('Gym', '18:00'));
    start();
    vi.setSystemTime(new Date(2026, 2, 11, 17, 55));
    vi.advanceTimersByTime(35 * MINUTE);
    expect(shown).toHaveLength(1);
  });

  it('a failed check is tried again and stops nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    timer = startReminderTimer(
      () => {
        calls += 1;
        if (calls === 1) throw new Error('database is locked');
      },
      () => null,
    );
    vi.advanceTimersByTime(MINUTE);
    expect(calls).toBe(2);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
