// DBA-M05 muscle groups: the client list mirrors the database dictionary and
// the legacy-text mapping of the migration; MoveKit taxonomy maps to the codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MUSCLE_GROUPS, NO_GROUP, MAX_OWN_GROUPS, codesFromText, groupsOf, groupLabels, groupCounts, inGroup, isMuscleCode,
  muscleLabel, nextGroupOrder, normalizeGroups, BIG_GROUPS, bigGroupOf, bigGroupCounts, bigGroupLabel, inBigGroup, toBigFilter,
} from '../js/supabase/muscle-groups.js';
import { withMuscleFilter, listExercises, countExercises } from '../js/supabase/workouts.js';
import { buildRows } from '../scripts/movekit/build-migration.mjs';

const migration = readFileSync(new URL('../supabase/migrations/20261215120000_muscle_groups.sql', import.meta.url), 'utf8');
const tax = JSON.parse(readFileSync(new URL('../scripts/movekit/taxonomy-ru.json', import.meta.url), 'utf8'));

test('MUSCLE_GROUPS is the dictionary inserted by the migration, in the same order', () => {
  const block = migration.split('insert into public.muscle_groups (code, name_ru, sort_order) values')[1].split(';')[0];
  const rows = [...block.matchAll(/\('([a-z_]+)',\s*'([^']+)',\s*(\d+)\)/g)].map((m) => ({ code: m[1], name: m[2], order: Number(m[3]) }));
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.sort((a, b) => a.order - b.order).map(({ code, name }) => ({ code, name })), MUSCLE_GROUPS.map((g) => ({ ...g })));
  assert.deepEqual(MUSCLE_GROUPS.map((g) => g.name), ['Шея', 'Трапеции', 'Плечи', 'Грудь', 'Спина', 'Поясница', 'Бицепс', 'Трицепс',
    'Предплечья', 'Пресс', 'Ягодицы', 'Квадрицепс', 'Задняя поверхность бедра', 'Приводящие', 'Икры']);
  assert.ok(Object.isFrozen(MUSCLE_GROUPS) && Object.isFrozen(MUSCLE_GROUPS[0]));
});

test('codesFromText matches the SQL synonym table of the migration', () => {
  const block = migration.split('join (values')[1].split(') as s(term, code)')[0];
  const pairs = [...block.matchAll(/\('([^']+)',\s*'([a-z_]+)'\)/g)].map((m) => [m[1], m[2]]);
  assert.ok(pairs.length >= 20);
  for (const [term, code] of pairs) assert.deepEqual(codesFromText(term), [code], term);
  for (const g of MUSCLE_GROUPS) assert.deepEqual(codesFromText(g.name), [g.code], `${g.name} maps to itself`);
  assert.deepEqual(codesFromText(' Квадрицепсы ,ягодицы, ноги'), ['quads', 'glutes']);
  assert.deepEqual(codesFromText('икры, передняя большеберцовая'), ['calves']);
  assert.deepEqual(codesFromText('Ёлка'), []);
  assert.deepEqual(codesFromText(null), []);
});

test('every MoveKit muscle has a code, consistent with its Russian translation', () => {
  assert.deepEqual(Object.keys(tax.muscleCodes).sort(), Object.keys(tax.muscles).sort());
  for (const [en, ru] of Object.entries(tax.muscles)) {
    assert.ok(isMuscleCode(tax.muscleCodes[en]), en);
    assert.deepEqual(codesFromText(ru), [tax.muscleCodes[en]], `${en} = ${ru}`);
  }
  const rec = { id: '1', name: 'Snatch', primaryMuscles: ['Glutes', 'Quadriceps', 'Hamstrings'], secondaryMuscles: ['Shoulders'],
    equipment: ['Dumbbell'], movementPattern: ['Pull'], difficulty: 'intermediate', url: 'https://movekit.com/exercises/x' };
  const [row] = buildRows([rec, { ...rec, id: '2', name: 'Tib', primaryMuscles: ['Calves', 'Tibialis'] }], new Map([['Snatch', 'Рывок'], ['Tib', 'Голень']]), tax, new Set()).rows;
  assert.deepEqual(row.muscle_groups, ['glutes', 'quads', 'hamstrings'], 'primary muscles only, order kept');
  assert.deepEqual(buildRows([{ ...rec, primaryMuscles: ['Calves', 'Tibialis'] }], new Map([['Snatch', 'Р']]), tax, new Set()).rows[0].muscle_groups, ['calves']);
});

test('groupsOf / labels / counts / filter values', () => {
  assert.deepEqual(groupsOf({ muscle_groups: ['quads', 'glutes'], muscle_group: 'спина' }), ['quads', 'glutes'], 'codes win');
  assert.deepEqual(groupsOf({ muscle_groups: [], muscle_group: 'кор' }), ['abs'], 'text before migration');
  assert.deepEqual(groupsOf({ muscle_groups: ['wings'], muscle_group: null }), []);
  assert.deepEqual(groupsOf(null), []);
  assert.deepEqual(groupLabels({ muscle_groups: ['hamstrings'] }), ['Задняя поверхность бедра']);
  assert.deepEqual(groupLabels({ muscle_group: 'ноги, руки' }), ['ноги', 'руки'], 'unmapped text is still shown');
  assert.equal(muscleLabel('abs'), 'Пресс');
  assert.equal(muscleLabel('x'), '');
  const items = [{ muscle_groups: ['chest', 'triceps'] }, { muscle_group: 'грудь' }, { muscle_groups: [] }];
  const c = groupCounts(items);
  assert.equal(c.byCode.chest, 2); assert.equal(c.byCode.triceps, 1); assert.equal(c.byCode.neck, 0); assert.equal(c.none, 1);
  assert.equal(Object.keys(c.byCode).length, 15);
  assert.ok(inGroup(items[0], 'triceps') && inGroup(items[0], '') && !inGroup(items[0], NO_GROUP) && inGroup(items[2], NO_GROUP));
});

test('chip order and validation', () => {
  assert.equal(MAX_OWN_GROUPS, 3);
  assert.deepEqual(nextGroupOrder([], 'abs', true), ['abs']);
  assert.deepEqual(nextGroupOrder(['abs'], 'chest', true), ['abs', 'chest']);
  assert.deepEqual(nextGroupOrder(['abs', 'chest', 'back'], 'neck', true), ['abs', 'chest', 'back'], 'fourth tick ignored');
  assert.deepEqual(nextGroupOrder(['abs', 'chest'], 'abs', false), ['chest'], 'next one becomes main');
  assert.deepEqual(nextGroupOrder(['abs'], 'wings', true), ['abs']);
  assert.deepEqual(normalizeGroups(undefined), []);
  assert.deepEqual(normalizeGroups(''), []);
  assert.deepEqual(normalizeGroups(['neck', 'neck', 'traps']), ['neck', 'traps']);
  assert.throws(() => normalizeGroups(['a']), /Неизвестная/);
  assert.throws(() => normalizeGroups(['neck', 'traps', 'chest', 'back']), /не больше 3/);
  assert.deepEqual(normalizeGroups(['neck', 'traps', 'chest', 'back', 'abs'], 5).length, 5);
});

test('catalogue filter (правка 4): big_group equals the big group, «Без группы» = null, old codes mapped, nothing for unknown', async () => {
  const log = [];
  const q = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : (...a) => { log.push([k, ...a]); return q; }) });
  withMuscleFilter(q, 'legs'); withMuscleFilter(q, 'neck'); withMuscleFilter(q, NO_GROUP); withMuscleFilter(q, ''); withMuscleFilter(q, 'drop table');
  assert.deepEqual(log, [['eq', 'big_group', 'legs'], ['eq', 'big_group', 'back'], ['is', 'big_group', null]]);

  const calls = [];
  const query = () => {
    const b = {
      select: (...a) => { calls.push(['select', ...a]); return b; }, eq: (...a) => { calls.push(['eq', ...a]); return b; },
      contains: (...a) => { calls.push(['contains', ...a]); return b; }, order: () => b, range: () => b, or: () => b,
      then: (res) => Promise.resolve({ data: [], count: 7, error: null }).then(res),
    };
    return b;
  };
  const sb = { from: () => query() };
  await listExercises(sb, '', { muscle: 'cardio' });
  assert.equal(await countExercises(sb, '', { muscle: 'cardio' }), 7);
  assert.equal(calls.filter((c) => c[0] === 'eq' && c[1] === 'big_group').length, 2);
  assert.deepEqual(calls.find((c) => c[0] === 'eq' && c[1] === 'big_group'), ['eq', 'big_group', 'cardio']);
});

// ------------------------------------------------------------------ правка 4: big groups
test('big groups: the owner\'s 8, every detailed muscle in exactly one, same as the generated column', () => {
  assert.deepEqual(BIG_GROUPS.map((g) => g.name), ['Ноги', 'Ягодицы', 'Грудь', 'Спина', 'Руки', 'Плечи', 'Кор', 'Кардио']);
  const all = BIG_GROUPS.flatMap((g) => g.muscles);
  assert.deepEqual([...all].sort(), MUSCLE_GROUPS.map((g) => g.code).sort(), 'each of the 15 muscles once');
  assert.deepEqual(BIG_GROUPS.find((g) => g.code === 'legs')?.muscles, ['quads', 'hamstrings', 'adductors', 'calves']);
  assert.deepEqual(BIG_GROUPS.find((g) => g.code === 'back')?.muscles, ['back', 'lower_back', 'traps', 'neck']);
  assert.deepEqual(BIG_GROUPS.find((g) => g.code === 'arms')?.muscles, ['biceps', 'triceps', 'forearms']);
  const sql = readFileSync(new URL('../supabase/migrations/20261219120000_big_muscle_groups.sql', import.meta.url), 'utf8');
  for (const g of BIG_GROUPS.filter((x) => x.muscles.length)) {
    const list = g.muscles.length === 1 ? `= '${g.muscles[0]}' then '${g.code}'` : `in (${g.muscles.map((m) => `'${m}'`).join(', ')}) then '${g.code}'`;
    assert.ok(sql.includes(`muscle_groups[1] ${list}`), g.code);
  }
});

test('bigGroupOf: main muscle, cardio by type or name, the server value wins', () => {
  assert.equal(bigGroupOf({ name: 'Жим лёжа', muscle_groups: ['chest', 'triceps'] }), 'chest');
  assert.equal(bigGroupOf({ name: 'Французский жим', muscle_groups: ['triceps'] }), 'arms');
  assert.equal(bigGroupOf({ name: 'Шраги', muscle_groups: ['traps'] }), 'back');
  assert.equal(bigGroupOf({ name: 'Ягодичный мост', muscle_groups: ['glutes', 'hamstrings'] }), 'glutes');
  assert.equal(bigGroupOf({ name: 'Скручивания', muscle_groups: ['abs'] }), 'core');
  assert.equal(bigGroupOf({ name: 'Темповый бег', muscle_groups: ['quads'], description: 'Основные мышцы: … Тип движения: кардио. Уровень: средний.' }), 'cardio');
  assert.equal(bigGroupOf({ name: 'Гребной тренажёр', muscle_groups: ['quads'] }), 'cardio');
  assert.equal(bigGroupOf({ name: 'Выпады в ходьбе', muscle_groups: ['quads'] }), 'legs', '«в ходьбе» is not cardio');
  assert.equal(bigGroupOf({ name: 'Тяга', muscle_group: 'Спина' }), 'back', 'legacy text');
  assert.equal(bigGroupOf({ name: 'Моё', muscle_groups: [] }), null);
  assert.equal(bigGroupOf({ name: 'Бег', muscle_groups: ['quads'], big_group: null }), null, 'server says none');
  assert.equal(toBigFilter('calves'), 'legs');
  assert.equal(toBigFilter(NO_GROUP), NO_GROUP);
  assert.equal(toBigFilter('x'), '');
  assert.equal(bigGroupLabel('core'), 'Кор');
  assert.equal(inBigGroup({ name: 'Жим', muscle_groups: ['chest'] }, 'chest'), true);
  assert.equal(inBigGroup({ name: 'Моё', muscle_groups: [] }, NO_GROUP), true);
  assert.deepEqual(bigGroupCounts([{ name: 'a', muscle_groups: ['quads'] }, { name: 'b', muscle_groups: ['calves'] }, { name: 'c' }]).byCode.legs, 2);
});
