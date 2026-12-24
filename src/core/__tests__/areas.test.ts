import { describe, expect, it } from 'vitest';
import { guessArea, isAreaId } from '../areas';

describe('areas', () => {
  it.each([
    ['Gym', 'gym'],
    ['Read 20 pages', 'mind'],
    ['Revise for finals', 'studies'],
    ['Solve two DSA problems', 'coding'],
    ['ML course lesson', 'ai'],
    ['Apply for internships', 'career'],
    ['Something else', null],
    ['Email mum', null], // "ai" inside a word doesn't count
  ])('guesses a part for "%s"', (name, area) => {
    expect(guessArea(name)).toBe(area);
  });

  it('knows its own ids only', () => {
    expect(isAreaId('gym')).toBe(true);
    expect(isAreaId('Gym')).toBe(false);
    expect(isAreaId(null)).toBe(false);
  });
});
