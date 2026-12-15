import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateOwnExercise, createOwnExercise, buildWorkoutFromDraft, setOwnExerciseGroups } from '../js/supabase/workouts.js';
import { exerciseCard, targetText, groupChipsHtml, groupEditorHtml } from '../js/supabase/catalogue-cards.js';
import { toolsHtml, ownFormHtml, exercisesWord, defaultWorkoutTitle } from '../js/supabase/draft-view.js';
import { suggestionRow } from '../js/supabase/autocomplete-view.js';

test('validateOwnExercise cleans and checks values', () => {
  assert.deepEqual(validateOwnExercise({ name: '  Мой   жим ', sets: '4', reps: '12', notes: ' медленно ' }), { name: 'Мой жим', sets: 4, reps: 12, notes: 'медленно', groups: [] });
  assert.deepEqual(validateOwnExercise({ name: 'Планка', sets: '', reps: '' }), { name: 'Планка', sets: null, reps: null, notes: null, groups: [] });
  assert.deepEqual(validateOwnExercise({ name: 'Жим', groups: ['triceps', 'chest', 'triceps'] }).groups, ['triceps', 'chest'], 'picking order kept, duplicates dropped');
  assert.deepEqual(validateOwnExercise({ name: 'Жим', groups: 'abs' }).groups, ['abs']);
  assert.throws(() => validateOwnExercise({ name: 'Ок', groups: ['chest', 'back', 'abs', 'glutes'] }), /не больше 3 групп/);
  assert.throws(() => validateOwnExercise({ name: 'Ок', groups: ['wings'] }), /Неизвестная группа/);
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
  await createOwnExercise(sb, { name: 'Шраги', groups: ['traps', 'neck'] });
  assert.deepEqual(calls, [
    ['create_own_exercise', { p_name: 'Мой жим', p_sets: 3, p_reps: null, p_notes: null }],
    ['build_workout_from_draft', { p_title: 'Ноги' }],
    ['create_own_exercise', { p_name: 'Шраги', p_sets: null, p_reps: null, p_notes: null, p_muscle_groups: ['traps', 'neck'] }],
  ]);
  await assert.rejects(createOwnExercise(sb, { name: '' }), /Введите/);
  await assert.rejects(createOwnExercise(sb, { name: 'Ок', groups: ['chest', 'back', 'abs', 'glutes'] }), /не больше 3/);
  assert.equal(calls.length, 3, 'invalid form is not sent');
});

test('targetText and own exercise card', () => {
  assert.equal(targetText(4, 12), '4 × 12');
  assert.equal(targetText(3, null), '3 подх.');
  assert.equal(targetText(null, 15), '15 повт.');
  assert.equal(targetText(null, null), '');
  const html = exerciseCard({ id: 'o1', name: 'Мой <жим>', owner_id: 'u1', default_sets: 4, default_reps: 12, default_notes: 'медленно' }, { favable: true });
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

test('tool buttons: «Избранные упражнения» with count, expanded state; hidden when not deployed', () => {
  const html = toolsHtml({ count: 3, favOpen: true, ownOpen: false });
  assert.match(html, /id="dba-fav-toggle"[^>]*aria-expanded="true"/);
  assert.match(html, /Избранные упражнения <span[^>]*id="dba-fav-badge"[^>]*>3</);
  assert.doesNotMatch(html, /Черновик/);
  assert.match(html, /id="dba-own-toggle"[^>]*aria-expanded="false"/);
  assert.match(html, /Создать своё упражнение/);
  assert.match(toolsHtml({ count: 0, favOpen: false, ownOpen: false }), /dba-count--zero/);
  const noFav = toolsHtml({ count: 0, favOpen: false, ownOpen: false, favourites: false });
  assert.doesNotMatch(noFav, /dba-fav-toggle/);
  assert.match(noFav, /dba-own-toggle/);
});

test('own exercise form fields', () => {
  const html = ownFormHtml({ error: '<x>' });
  for (const id of ['dba-own-name', 'dba-own-sets', 'dba-own-reps', 'dba-own-notes', 'dba-own-save']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /&lt;x&gt;/);
  assert.equal((html.match(/name="groups"/g) || []).length, 15, '15 muscle-group chips');
  assert.match(html, /<legend>Группы мышц <span class="mut">\(до 3; первая — основная\)<\/span><\/legend>/);
  assert.match(ownFormHtml({ groups: ['abs'] }), /<label class="dba-chip on main" for="dba-own-group-abs"><input type="checkbox" id="dba-own-group-abs" name="groups" value="abs" checked>Пресс/);
});

test('muscle-group chips: picking order, main group, limit of 3', () => {
  const html = groupChipsHtml({ name: 'groups', idPrefix: 'p', picked: ['glutes', 'quads', 'hamstrings'] });
  assert.match(html, /class="dba-chip on main" for="p-glutes"/);
  assert.match(html, /class="dba-chip on" for="p-quads"/);
  assert.equal((html.match(/ disabled>/g) || []).length, 12, 'the other 12 are disabled at the limit');
  assert.doesNotMatch(groupChipsHtml({ name: 'groups', idPrefix: 'p', picked: ['abs'] }), / disabled>/);
});

test('own card: «Указать группу мышц» for the owner; editor; tags from codes', () => {
  const none = exerciseCard({ id: 'o1', name: 'Моё', owner_id: 'u1', muscle_groups: [] }, { editGroups: true });
  assert.match(none, /<button type="button" class="dba-group-btn dba-group-btn--none" data-own-groups="o1">Указать группу мышц<\/button>/);
  assert.match(none, /Без группы мышц — не видно в фильтрах по группам/);
  const some = exerciseCard({ id: 'o2', name: 'Моё 2', owner_id: 'u1', muscle_group: 'Шея', muscle_groups: ['neck'] }, { editGroups: true });
  assert.match(some, /data-own-groups="o2">Изменить группы мышц</);
  assert.match(some, /<span class="tag">Шея<\/span>/);
  assert.doesNotMatch(exerciseCard({ id: 'o1', name: 'Моё', owner_id: 'u1' }), /data-own-groups/, 'not for a client viewing the trainer\'s exercise');
  assert.doesNotMatch(exerciseCard({ id: 'g', name: 'Жим', owner_id: null }, { editGroups: true }), /data-own-groups/, 'never on global exercises');
  const ed = groupEditorHtml({ id: 'o1', name: 'Моё <x>' }, ['neck']);
  assert.match(ed, /<form class="dba-group-edit" data-group-edit="o1">/);
  assert.match(ed, /<legend>Группы мышц: Моё &lt;x&gt;/);
  assert.match(ed, /id="dba-ge-o1-neck" name="groups" value="neck" checked/);
  assert.match(ed, /Сохранить группы/);
});

test('setOwnExerciseGroups updates own rows only, with checked codes', async () => {
  const calls = [];
  const q = {
    update: (v) => { calls.push(['update', v]); return q; }, eq: (c, v) => { calls.push(['eq', c, v]); return q; },
    not: (c, op, v) => { calls.push(['not', c, op, v]); return q; }, select: () => q,
    single: async () => ({ data: { id: 'o1', muscle_groups: ['neck'] }, error: null }),
  };
  const sb = { from: (t) => { calls.push(['from', t]); return q; } };
  assert.deepEqual(await setOwnExerciseGroups(sb, 'o1', ['neck', 'neck']), { id: 'o1', muscle_groups: ['neck'] });
  assert.deepEqual(calls, [['from', 'exercises'], ['update', { muscle_groups: ['neck'] }], ['eq', 'id', 'o1'], ['not', 'owner_id', 'is', null]]);
  await assert.rejects(setOwnExerciseGroups(sb, 'o1', ['chest', 'back', 'abs', 'glutes']), /не больше 3/);
  await assert.rejects(setOwnExerciseGroups(sb, 'o1', ['wings']), /Неизвестная/);
});
