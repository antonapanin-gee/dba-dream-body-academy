// DBA-M05 muscle groups: the client list mirrors the database dictionary and
// the legacy-text mapping of the migration; MoveKit taxonomy maps to the codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MUSCLE_GROUPS, NO_GROUP, MAX_OWN_GROUPS, codesFromText, groupsOf, groupLabels, groupCounts, inGroup, isMuscleCode,
  muscleLabel, nextGroupOrder, normalizeGroups,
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

test('catalogue filter: contains the code, «Без группы» = empty array, nothing for unknown', async () => {
  const log = [];
  const q = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : (...a) => { log.push([k, ...a]); return q; }) });
  withMuscleFilter(q, 'neck'); withMuscleFilter(q, NO_GROUP); withMuscleFilter(q, ''); withMuscleFilter(q, 'drop table');
  assert.deepEqual(log, [['contains', 'muscle_groups', ['neck']], ['eq', 'muscle_groups', '{}']]);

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
  await listExercises(sb, '', { muscle: 'calves' });
  assert.equal(await countExercises(sb, '', { muscle: 'calves' }), 7);
  assert.equal(calls.filter((c) => c[0] === 'contains').length, 2);
  assert.deepEqual(calls.find((c) => c[0] === 'contains'), ['contains', 'muscle_groups', ['calves']]);
});
