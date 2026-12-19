// @ts-check
// DBA-M05 muscle groups: the 15 groups of the exercise filters, in body order
// (top to bottom). Mirrors public.muscle_groups (migration 20261215090000);
// tests/muscle-groups.test.js checks that both lists are the same. Pure helpers,
// no I/O.

/** @typedef {{ code: string, name: string }} MuscleGroup */

/** @type {ReadonlyArray<MuscleGroup>} */
export const MUSCLE_GROUPS = Object.freeze([
  { code: 'neck', name: 'Шея' },
  { code: 'traps', name: 'Трапеции' },
  { code: 'shoulders', name: 'Плечи' },
  { code: 'chest', name: 'Грудь' },
  { code: 'back', name: 'Спина' },
  { code: 'lower_back', name: 'Поясница' },
  { code: 'biceps', name: 'Бицепс' },
  { code: 'triceps', name: 'Трицепс' },
  { code: 'forearms', name: 'Предплечья' },
  { code: 'abs', name: 'Пресс' },
  { code: 'glutes', name: 'Ягодицы' },
  { code: 'quads', name: 'Квадрицепс' },
  { code: 'hamstrings', name: 'Задняя поверхность бедра' },
  { code: 'adductors', name: 'Приводящие' },
  { code: 'calves', name: 'Икры' },
].map((g) => Object.freeze(g)));

/**
 * DBA-M05 правка 4 (2026-12-19): the catalogue filters by 8 BIG groups only;
 * the 15 detailed groups above stay in the data and on the cards. An exercise
 * belongs to one big group — by its main muscle (first code), cardio by the
 * exercise type. Mirrors exercises.big_group (migration 20261219120000).
 * @type {ReadonlyArray<{ code: string, name: string, muscles: ReadonlyArray<string> }>}
 */
export const BIG_GROUPS = Object.freeze([
  { code: 'legs', name: 'Ноги', muscles: ['quads', 'hamstrings', 'adductors', 'calves'] },
  { code: 'glutes', name: 'Ягодицы', muscles: ['glutes'] },
  { code: 'chest', name: 'Грудь', muscles: ['chest'] },
  { code: 'back', name: 'Спина', muscles: ['back', 'lower_back', 'traps', 'neck'] },
  { code: 'arms', name: 'Руки', muscles: ['biceps', 'triceps', 'forearms'] },
  { code: 'shoulders', name: 'Плечи', muscles: ['shoulders'] },
  { code: 'core', name: 'Кор', muscles: ['abs'] },
  { code: 'cardio', name: 'Кардио', muscles: [] },
].map((g) => Object.freeze({ ...g, muscles: Object.freeze(g.muscles) })));

const BIG_BY_CODE = new Map(BIG_GROUPS.map((g) => [g.code, g]));
/** @type {Map<string, string>} */
const BIG_OF_MUSCLE = new Map(BIG_GROUPS.flatMap((g) => g.muscles.map((m) => [m, g.code])));
// Same tests as the generated column: the type in the imported description, or a cardio name.
const CARDIO_TYPE = /Тип( движения)?: [^.]*кардио/i;
const CARDIO_NAME = /^(бег|длительный бег|ходьба|езда на велосипеде|велотренаж|велосипед|эллипс|гребля|гребной тренаж|прыжки на скакалке|скакалка|степпер|кардио)/i;

/** @param {unknown} code */
export function isBigGroup(code) {
  return typeof code === 'string' && BIG_BY_CODE.has(code);
}

/** «Ноги» for 'legs'; '' for an unknown code. @param {string} code */
export function bigGroupLabel(code) {
  return BIG_BY_CODE.get(code)?.name ?? '';
}

/**
 * A filter value from a link or an old URL: a big group, NO_GROUP, or a
 * detailed muscle code (#/catalogue?muscle=quads) mapped to its big group.
 * @param {unknown} value
 */
export function toBigFilter(value) {
  if (value === NO_GROUP || isBigGroup(value)) return /** @type {string} */ (value);
  if (isMuscleCode(value)) return BIG_OF_MUSCLE.get(/** @type {string} */ (value)) ?? '';
  return '';
}

/**
 * The big group of an exercise: the server's `big_group` when the row has it,
 * else computed the same way (cardio by type, then the main muscle); null = none.
 * @param {{ big_group?: string | null, name?: string | null, description?: string | null,
 *           muscle_groups?: string[] | null, muscle_group?: string | null } | null | undefined} ex
 * @returns {string | null}
 */
export function bigGroupOf(ex) {
  if (ex && 'big_group' in ex) return isBigGroup(ex.big_group) ? /** @type {string} */ (ex.big_group) : null;
  if (CARDIO_TYPE.test(String(ex?.description ?? '')) || CARDIO_NAME.test(String(ex?.name ?? '').trim())) return 'cardio';
  return BIG_OF_MUSCLE.get(groupsOf(ex)[0] ?? '') ?? null;
}

/** Does the exercise belong to the big-group filter (a big code, NO_GROUP, or '' = any)? @param {any} ex @param {string} value */
export function inBigGroup(ex, value) {
  if (!value) return true;
  const big = bigGroupOf(ex);
  return value === NO_GROUP ? big === null : big === toBigFilter(value);
}

/**
 * How many of the items are in each big group (one group per item), and how many have none.
 * @param {any[] | null | undefined} items
 * @returns {{ byCode: Record<string, number>, none: number }}
 */
export function bigGroupCounts(items) {
  /** @type {Record<string, number>} */ const byCode = Object.fromEntries(BIG_GROUPS.map((g) => [g.code, 0]));
  let none = 0;
  for (const ex of items || []) {
    const big = bigGroupOf(ex);
    if (big) byCode[big] += 1; else none += 1;
  }
  return { byCode, none };
}

/** Filter value for exercises without a muscle group. */
export const NO_GROUP = '_none';

/** Most groups a trainer can give an own exercise (the server checks the same). */
export const MAX_OWN_GROUPS = 3;

const BY_CODE = new Map(MUSCLE_GROUPS.map((g) => [g.code, g]));

// Legacy text (MoveKit / seed / free text) -> code; same table as
// private.muscle_codes_from_text in the migration.
/** @type {Record<string, string>} */
const SYNONYMS = {
  'шея': 'neck',
  'трапеции': 'traps', 'трапеция': 'traps',
  'плечи': 'shoulders', 'дельты': 'shoulders',
  'грудь': 'chest',
  'спина': 'back',
  'поясница': 'lower_back',
  'бицепс': 'biceps',
  'трицепс': 'triceps',
  'предплечья': 'forearms',
  'пресс': 'abs', 'кор': 'abs',
  'ягодицы': 'glutes',
  'квадрицепс': 'quads', 'квадрицепсы': 'quads',
  'задняя поверхность бедра': 'hamstrings', 'бицепс бедра': 'hamstrings',
  'приводящие': 'adductors',
  'икры': 'calves', 'передняя большеберцовая': 'calves',
};

/** @param {unknown} code */
export function isMuscleCode(code) {
  return typeof code === 'string' && BY_CODE.has(code);
}

/** «Задняя поверхность бедра» for 'hamstrings'; '' for an unknown code. @param {string} code */
export function muscleLabel(code) {
  return BY_CODE.get(code)?.name ?? '';
}

/**
 * Codes for legacy text: «кор, бицепс бедра» -> ['abs', 'hamstrings']. Unknown
 * words are dropped, duplicates removed, order kept.
 * @param {unknown} text
 */
export function codesFromText(text) {
  /** @type {string[]} */ const out = [];
  for (const part of String(text ?? '').split(',')) {
    const key = part.replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    const code = SYNONYMS[key];
    if (code && !out.includes(code)) out.push(code);
  }
  return out;
}

/**
 * Muscle-group codes of an exercise: `muscle_groups` from the server, or (for
 * rows from before the migration) mapped from the `muscle_group` text.
 * @param {{ muscle_groups?: string[] | null, muscle_group?: string | null } | null | undefined} ex
 * @returns {string[]}
 */
export function groupsOf(ex) {
  const codes = Array.isArray(ex?.muscle_groups) ? ex.muscle_groups.filter(isMuscleCode) : [];
  return codes.length ? [...new Set(codes)] : codesFromText(ex?.muscle_group);
}

/**
 * Display names of an exercise's groups; for rows whose text maps to nothing,
 * the text itself (split on commas) so nothing the trainer wrote is hidden.
 * @param {{ muscle_groups?: string[] | null, muscle_group?: string | null } | null | undefined} ex
 */
export function groupLabels(ex) {
  const codes = groupsOf(ex);
  if (codes.length) return codes.map(muscleLabel);
  return String(ex?.muscle_group ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Does the exercise belong to the filter value (a code, NO_GROUP, or '' = any)? @param {any} ex @param {string} value */
export function inGroup(ex, value) {
  if (!value) return true;
  const codes = groupsOf(ex);
  return value === NO_GROUP ? codes.length === 0 : codes.includes(value);
}

/**
 * How many of the items are in each group (an item with two groups counts in
 * both), and how many have none.
 * @param {any[] | null | undefined} items
 * @returns {{ byCode: Record<string, number>, none: number }}
 */
export function groupCounts(items) {
  /** @type {Record<string, number>} */ const byCode = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g.code, 0]));
  let none = 0;
  for (const ex of items || []) {
    const codes = groupsOf(ex);
    if (!codes.length) none += 1;
    for (const c of codes) byCode[c] += 1;
  }
  return { byCode, none };
}

/**
 * Cleans a list of codes picked in a form: known codes only, no duplicates,
 * picking order kept; throws a Russian message above `max`.
 * @param {unknown} codes @param {number} [max]
 * @returns {string[]}
 */
export function normalizeGroups(codes, max = MAX_OWN_GROUPS) {
  const list = Array.isArray(codes) ? codes : codes == null || codes === '' ? [] : [codes];
  /** @type {string[]} */ const out = [];
  for (const c of list) {
    const code = String(c);
    if (!isMuscleCode(code)) throw new Error('Неизвестная группа мышц.');
    if (!out.includes(code)) out.push(code);
  }
  if (out.length > max) throw new Error(`Выберите не больше ${max} групп мышц.`);
  return out;
}

/**
 * Picking order after a chip is ticked or unticked (first = main group); a tick
 * beyond `max` is ignored.
 * @param {string[]} order @param {string} code @param {boolean} checked @param {number} [max]
 */
export function nextGroupOrder(order, code, checked, max = MAX_OWN_GROUPS) {
  const rest = order.filter((c) => c !== code && isMuscleCode(c));
  if (!checked || !isMuscleCode(code)) return rest;
  return rest.length >= max ? rest : [...rest, code];
}
