import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateOwnExercise, createOwnExercise, buildWorkoutFromDraft } from '../js/supabase/workouts.js';
import { exerciseCard, targetText } from '../js/supabase/catalogue-cards.js';
import { toolsHtml, draftPanelHtml, ownFormHtml, exercisesWord, defaultWorkoutTitle } from '../js/supabase/draft-view.js';
import { suggestionRow } from '../js/supabase/autocomplete-view.js';

test('validateOwnExercise cleans and checks values', () => {
  assert.deepEqual(validateOwnExercise({ name: '  Мой   жим ', sets: '4', reps: '12', notes: ' медленно ' }), { name: 'Мой жим', sets: 4, reps: 12, notes: 'медленно' });
  assert.deepEqual(validateOwnExercise({ name: 'Планка', sets: '', reps: '' }), { name: 'Планка', sets: null, reps: null, notes: null });
  assert.throws(() => validateOwnExercise({ name: ' ' }), /Введите название/);
  assert.throws(() => validateOwnExercise({ name: 'x'.repeat(121) }), /до 120/);
  assert.throws(() => validateOwnExercise({ name: 'Ок', sets: '0' }), /Подходы/);
  assert.throws(() => validateOwnExercise({ name: 'Ок', sets: '2.5' }), /Подходы/);
  assert.throws(() => validateOwnExercise({ name: 'Ок', reps: '1001' }), /Повторы/);
  assert.throws(() => validateOwnExercise({ name: 'Ок', notes: 'x'.repeat(1001) }), /Заметка/);
});

test('createOwnExercise / buildWorkoutFromDraft call the RPCs', async () => {
  const calls = [];
  const sb = { rpc: async (fn, args) => { calls.push([fn, args]); return { data: { ok: true }, error: null }; } };
  await createOwnExercise(sb, { name: ' Мой  жим', sets: '3', reps: '', notes: '' });
  await buildWorkoutFromDraft(sb, 'Ноги');
  assert.deepEqual(calls, [
    ['create_own_exercise', { p_name: 'Мой жим', p_sets: 3, p_reps: null, p_notes: null }],
    ['build_workout_from_draft', { p_title: 'Ноги' }],
  ]);
  await assert.rejects(createOwnExercise(sb, { name: '' }), /Введите/);
  assert.equal(calls.length, 2, 'invalid form is not sent');
});

test('targetText and own exercise card', () => {
  assert.equal(targetText(4, 12), '4 × 12');
  assert.equal(targetText(3, null), '3 подх.');
  assert.equal(targetText(null, 15), '15 повт.');
  assert.equal(targetText(null, null), '');
  const html = exerciseCard({ id: 'o1', name: 'Мой <жим>', owner_id: 'u1', default_sets: 4, default_reps: 12, default_notes: 'медленно' }, { addable: true });
  assert.match(html, /data-own="true"/);
  assert.match(html, /Моё упражнение/);
  assert.match(html, /4 × 12/);
  assert.match(html, /медленно/);
  assert.match(html, /Мой &lt;жим&gt;/);
  assert.doesNotMatch(exerciseCard({ id: 'g', name: 'Жим', owner_id: null }), /Моё|data-own/);
  assert.match(suggestionRow({ id: 'o1', name: 'Мой жим', owner_id: 'u1', default_sets: 4, default_reps: 12 }, 0, 'L', 'жим', 0), /моё.*4 × 12/s);
});

test('Russian plural and default title', () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22, 25, 112].map(exercisesWord),
    ['упражнение', 'упражнения', 'упражнений', 'упражнений', 'упражнение', 'упражнения', 'упражнений', 'упражнений']);
  assert.equal(defaultWorkoutTitle(new Date(2026, 11, 3)), 'Тренировка 03.12.2026');
});

test('tool buttons show the count and expanded state', () => {
  const html = toolsHtml({ count: 3, draftOpen: true, ownOpen: false });
  assert.match(html, /id="dba-draft-toggle"[^>]*aria-expanded="true"/);
  assert.match(html, /id="dba-draft-badge"[^>]*>3</);
  assert.match(html, /id="dba-own-toggle"[^>]*aria-expanded="false"/);
  assert.match(html, /Создать своё упражнение/);
  assert.match(toolsHtml({ count: 0, draftOpen: false, ownOpen: false }), /dba-count--zero/);
});

test('draft panel: empty, list, build form, saved workouts', () => {
  const empty = draftPanelHtml({ items: [] });
  assert.match(empty, /Черновик пуст/);
  assert.match(empty, /id="dba-build-btn" disabled/);
  const items = [{ id: 'i1', exercise_id: 'e1', name: 'Мой жим', sets: 4, reps: 12, notes: 'медленно', own: true }, { id: 'i2', exercise_id: 'e2', name: 'Тяга', sets: 3, reps: null }];
  const list = draftPanelHtml({ items });
  assert.equal((list.match(/data-remove-item/g) || []).length, 2);
  assert.match(list, /4 × 12/);
  assert.match(list, /медленно/);
  assert.match(list, /id="dba-build-btn">Собрать тренировку/);
  const form = draftPanelHtml({ items, building: true, title: 'Ноги "А"' });
  assert.match(form, /id="dba-build-title"[^>]*value="Ноги &quot;А&quot;"/);
  assert.match(form, /Сохранить тренировку \(2 упражнения\)/);
  assert.match(form, /черновик очищается/);
  const saved = draftPanelHtml({ items: [], saved: [{ id: 't1', title: 'Ноги', items }], lastBuiltId: 't1' });
  assert.match(saved, /Мои собранные тренировки/);
  assert.match(saved, /dba-saved--new/);
  assert.match(saved, /Мой жим \(4 × 12\) · Тяга \(3 подх\.\)/);
});

test('own exercise form fields', () => {
  const html = ownFormHtml({ error: '<x>' });
  for (const id of ['dba-own-name', 'dba-own-sets', 'dba-own-reps', 'dba-own-notes', 'dba-own-save']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /&lt;x&gt;/);
});
