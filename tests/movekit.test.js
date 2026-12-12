import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exerciseSearchFilter } from '../js/supabase/workouts.js';
import { parseNames, seededExerciseNames, buildRows, renderSql } from '../scripts/movekit/build-migration.mjs';

const tax = JSON.parse(readFileSync(new URL('../scripts/movekit/taxonomy-ru.json', import.meta.url), 'utf8'));
const rec = (o) => ({ id: '1', slug: 'x', name: 'Pendlay Row', aliases: [], primaryMuscles: ['Back'], secondaryMuscles: ['Biceps'],
  equipment: ['Barbell'], movementPattern: ['Pull'], difficulty: 'intermediate', url: 'https://movekit.com/exercises/x',
  poster: 'https://previews.movekit.com/p.webp', preview: 'https://previews.movekit.com/v.mp4', ...o });

test('exerciseSearchFilter searches Russian and English names and strips filter syntax', () => {
  assert.equal(exerciseSearchFilter('  '), '');
  assert.equal(exerciseSearchFilter('присед'), 'name.ilike.*присед*,name_en.ilike.*присед*');
  assert.equal(exerciseSearchFilter('a,b(c)*%:."d'), 'name.ilike.*a b c d*,name_en.ilike.*a b c d*');
});

test('parseNames reads translations, untranslated lines and rejects duplicates', () => {
  const m = parseNames('# c\nPendlay Row => Тяга Пендлея\nArc Trainer\n');
  assert.equal(m.get('Pendlay Row'), 'Тяга Пендлея');
  assert.equal(m.get('Arc Trainer'), '');
  assert.throws(() => parseNames('A => Б\nA => В'), /duplicate/);
});

test('names-ru.txt covers no name twice and seed parser finds the 18 seeded exercises', () => {
  const names = parseNames(readFileSync(new URL('../scripts/movekit/names-ru.txt', import.meta.url), 'utf8'));
  assert.equal(names.size, 697);
  assert.equal(seededExerciseNames(readFileSync(new URL('../supabase/seed.sql', import.meta.url), 'utf8')).size, 18);
});

test('buildRows translates, keeps English name, skips seed duplicates, never imports media', () => {
  const names = new Map([['Pendlay Row', 'Тяга Пендлея'], ['Arc Trainer', ''], ['Barbell Squat', 'Приседания со штангой']]);
  const built = buildRows([rec({}), rec({ id: '2', name: 'Arc Trainer' }), rec({ id: '3', name: 'Barbell Squat' })],
    names, tax, new Set(['приседания со штангой']));
  assert.equal(built.rows.length, 2);
  assert.deepEqual(built.skipped.map((s) => s.id), ['3']);
  const [a, b] = built.rows;
  assert.equal(a.name, 'Тяга Пендлея'); assert.equal(a.name_en, 'Pendlay Row'); assert.equal(a.translated, true);
  assert.equal(a.muscle_group, 'спина'); assert.equal(a.equipment, 'штанга');
  assert.match(a.description, /Вспомогательные: бицепс\. Тип движения: тяга\. Уровень: средний\. Данные: MoveKit \(movekit\.com\), CC BY 4\.0\.$/);
  assert.equal(b.name, 'Arc Trainer'); assert.equal(b.translated, false);
  const sql = renderSql(built, 3);
  assert.doesNotMatch(sql, /previews\.movekit\.com/);
  assert.match(sql, /on conflict \(source, external_id\) do update/);
  assert.match(sql, /'Тяга Пендлея'/);
});

test('buildRows fails on missing translations and unknown taxonomy values', () => {
  assert.throws(() => buildRows([rec({})], new Map(), tax, new Set()), /no line/);
  assert.throws(() => buildRows([rec({ primaryMuscles: ['Wings'] })], new Map([['Pendlay Row', 'Т']]), tax, new Set()), /taxonomy/);
});

test('exercise search falls back to the Russian name when name_en does not exist yet', async () => {
  const { listExercises, countExercises } = await import('../js/supabase/workouts.js');
  const filters = [];
  const fakeQuery = () => {
    let f = '';
    const q = {
      select: () => q, eq: () => q, order: () => q, range: () => q,
      or: (x) => { f = x; return q; },
      then: (res) => { filters.push(f); return Promise.resolve(f.includes('name_en')
        ? { data: null, count: null, error: { code: '42703', message: 'column exercises.name_en does not exist' } }
        : { data: [{ id: '1', name: 'Присед' }], count: 1, error: null }).then(res); },
    };
    return q;
  };
  const sb = { from: () => fakeQuery() };
  assert.deepEqual(await listExercises(sb, 'присед'), [{ id: '1', name: 'Присед' }]);
  assert.equal(await countExercises(sb, 'присед'), 1);
  assert.deepEqual(filters, ['name.ilike.*присед*,name_en.ilike.*присед*', 'name.ilike.*присед*',
    'name.ilike.*присед*,name_en.ilike.*присед*', 'name.ilike.*присед*']);
});
