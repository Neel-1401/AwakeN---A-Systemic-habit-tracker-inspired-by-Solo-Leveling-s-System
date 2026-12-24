/** The six parts of the hexagon, clockwise from the top. */
export const AREAS = [
  { id: 'gym', name: 'Gym' },
  { id: 'mind', name: 'Mind' },
  { id: 'studies', name: 'Studies' },
  { id: 'coding', name: 'Coding' },
  { id: 'ai', name: 'AI' },
  { id: 'career', name: 'Career' },
] as const;

export type AreaId = (typeof AREAS)[number]['id'];

export const AREA_IDS: readonly AreaId[] = AREAS.map((area) => area.id);

export function isAreaId(value: unknown): value is AreaId {
  return AREAS.some((area) => area.id === value);
}

export function areaName(id: AreaId): string {
  return AREAS.find((area) => area.id === id)!.name;
}

/** Checked in order, so "ML project" is AI rather than Coding. */
const HINTS: readonly [AreaId, RegExp][] = [
  ['ai', /\b(ai|ml|machine learning|deep learning|neural|kaggle|llms?)\b/i],
  ['career', /\b(intern\w*|jobs?|resume|cv|linkedin|portfolio|career|apply|applications?|network(ing)?)\b/i],
  ['coding', /\b(cod(e|ing)|dsa|leetcode|striver|program(ming)?|git(hub)?|projects?|python|java(script)?|c\+\+)/i],
  ['studies', /\b(stud(y|ies|ying)|revis(e|ion|ing)|lectures?|maths?|exams?|finals|notes|class(es)?|homework|assignments?)\b/i],
  ['gym', /\b(gym|workout|exercise|run(ning)?|walk(ing)?|stretch(ing)?|yoga|swim(ming)?|cardio|push[- ]?ups?|lift(ing)?|steps)\b/i],
  ['mind', /\b(read(ing)?|book|pages|meditat\w*|journal(ling|ing)?|guitar|piano|music|sleep|draw(ing)?|water)\b/i],
];

/** A suggestion for the "sort your habits" form. Never saved without the person confirming it. */
export function guessArea(habitName: string): AreaId | null {
  return HINTS.find(([, pattern]) => pattern.test(habitName))?.[0] ?? null;
}
