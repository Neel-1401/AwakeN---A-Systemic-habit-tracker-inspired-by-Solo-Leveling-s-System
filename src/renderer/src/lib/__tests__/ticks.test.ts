import { describe, expect, it } from 'vitest';
import type { HabitLog } from '../../../../core/types';
import { applyTicks, createTicker, tickKey, type Ticks } from '../ticks';

const DAY = '2026-12-25';
const log = (habitId: string, date = DAY): HabitLog => ({
  id: `${habitId}-${date}`,
  habitId,
  date,
  completedAt: '',
  createdAt: '',
  updatedAt: '',
  deletedAt: null,
});
const days = (logs: HabitLog[]) => logs.map((l) => tickKey(l.habitId, l.date));

/** A save that waits until the test answers it. */
function setup() {
  const answers: { ok(done: boolean): void; fail(): void }[] = [];
  let ticks: Ticks = new Map();
  const seen: (boolean | undefined)[] = [];
  const toggle = createTicker(
    () =>
      new Promise((resolve, reject) =>
        answers.push({
          ok: (done) => resolve({ deletedAt: done ? null : '2026-12-25T10:00:00.000Z' }),
          fail: () => reject(new Error('disk full')),
        }),
      ),
    (next) => {
      ticks = next;
      seen.push(next.get(tickKey('gym', DAY)));
    },
  );
  return { answers, seen, toggle, shown: () => ticks.get(tickKey('gym', DAY)) };
}

describe('applyTicks', () => {
  it('adds and removes ticks, and never doubles one that has been loaded', () => {
    const loaded = [log('gym', '2026-12-24'), log('gym'), log('read')];
    const ticks = new Map([
      [tickKey('gym', DAY), false],
      [tickKey('read', DAY), true],
      [tickKey('walk', DAY), true],
    ]);
    expect(days(applyTicks(loaded, ticks))).toEqual(['gym|2026-12-24', 'read|2026-12-25', 'walk|2026-12-25']);
  });
});

describe('createTicker', () => {
  it('shows the tick before it is saved, and changes nothing once it is', async () => {
    const { answers, seen, toggle } = setup();
    const saving = toggle('gym', DAY, false);
    expect(seen).toEqual([true]);
    answers[0].ok(true);
    await saving;
    expect(seen).toEqual([true]);
  });

  it('undoes the tick and passes the error on when saving fails', async () => {
    const { answers, seen, toggle } = setup();
    const saving = toggle('gym', DAY, false);
    answers[0].fail();
    await expect(saving).rejects.toThrow('disk full');
    expect(seen).toEqual([true, false]);
  });

  it('quick clicks: only the last answer counts', async () => {
    const { answers, seen, toggle } = setup();
    const first = toggle('gym', DAY, false);
    const second = toggle('gym', DAY, false);
    answers[0].ok(true);
    await first;
    answers[1].ok(false);
    await second;
    expect(seen).toEqual([true, false]);
  });

  it('quick clicks that fail end up as the database has it', async () => {
    const both = setup();
    const saves = [both.toggle('gym', DAY, false), both.toggle('gym', DAY, false)];
    both.answers.forEach((answer) => answer.fail());
    await Promise.allSettled(saves);
    expect(both.shown()).toBe(false);

    // Only the first fails: the second save then ticks it.
    const one = setup();
    const first = one.toggle('gym', DAY, false);
    const second = one.toggle('gym', DAY, false);
    one.answers[0].fail();
    one.answers[1].ok(true);
    await Promise.allSettled([first, second]);
    expect(one.shown()).toBe(true);
  });
});
