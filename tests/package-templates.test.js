// Раунд 5, DBA-M16, v1.25.0: «Мои тренировки» и «Мои пакеты» в базе (флаг packageTemplates).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  workoutFromTemplate, packageFromRow, templateErrorMessage, saveWorkout, savePackage, setPackageActive, duplicatePackage,
  listPackages, packageFieldsFromForm, packageTermsText, importPlan, importFromBrowser, importResultText,
} from '../js/supabase/package-templates.js';

const EX = '00000000-0000-0000-0000-0000000000e1';

function rpcSb(handler) {
  const calls = [];
  return { calls, rpc: async (name, args) => { calls.push([name, args]); return handler(name, args, calls.length); } };
}

test('workoutFromTemplate: exercises in order, numbers as text, catalogue id kept', () => {
  const w = workoutFromTemplate({
    id: 'w1', title: 'Ноги',
    workout_template_exercises: [
      { position: 2, exercise_id: 'e2', target_sets: 3, target_reps: null, target_weight_kg: null, notes: null, exercises: { name: 'Выпады' } },
      { position: 1, exercise_id: EX, target_sets: 4, target_reps: 8, target_weight_kg: '62.50', notes: '90 сек', recommendation: 'Спина ровная', video_url: 'https://youtu.be/x', exercises: { name: 'Присед' } },
    ],
  });
  assert.deepEqual(w, {
    id: 'w1', title: 'Ноги', exercises: [
      { name: 'Присед', exerciseId: EX, sets: '4', reps: '8', weight: '62.5 кг', note: '90 сек', recommendation: 'Спина ровная', videoUrl: 'https://youtu.be/x' },
      { name: 'Выпады', exerciseId: 'e2', sets: '3', reps: '', weight: '', note: '', recommendation: '', videoUrl: '' },
    ],
  });
});

test('packageFromRow: workouts in order (repeats kept), terms and active switch', () => {
  assert.deepEqual(packageFromRow({
    id: 'p1', title: 'Две недели', sessions_total: 8, valid_days: 14, note: 'n', is_active: false,
    package_template_workouts: [{ position: 2, workout_template_id: 'w2' }, { position: 1, workout_template_id: 'w1' }, { position: 3, workout_template_id: 'w1' }],
  }), { id: 'p1', name: 'Две недели', workoutIds: ['w1', 'w2', 'w1'], active: false, sessionsTotal: 8, validDays: 14, note: 'n' });
  assert.equal(packageFromRow({ id: 'p', title: 't', package_template_workouts: [{ position: 1, workout_template_id: 'w' }] }).sessionsTotal, 1);
});

test('saveWorkout: sends catalogue exercises to save_workout_template; refuses hand-typed ones before the call', async () => {
  const sb = rpcSb(() => ({ data: 'w9', error: null }));
  assert.equal(await saveWorkout(sb, { id: 'w1', title: 'Ноги', exercises: [{ name: 'Присед', exerciseId: EX, sets: '4', reps: '8', weight: '60', note: '' }] }), 'w9');
  assert.equal(sb.calls[0][0], 'save_workout_template');
  assert.equal(sb.calls[0][1].p_id, 'w1');
  assert.equal(sb.calls[0][1].p_exercises[0].exercise_id, EX);
  assert.equal(sb.calls[0][1].p_exercises[0].target_sets, 4);
  await assert.rejects(saveWorkout(sb, { title: 'X', exercises: [{ name: 'Своё упражнение', sets: '3' }] }), /не выбрано из каталога/);
  assert.equal(sb.calls.length, 1);
});

test('the package RPCs: arguments, and refusals keep the SQLSTATE at cause.code', async () => {
  const sb = rpcSb((name) => name === 'save_package_template' ? { data: 'p1', error: null } : name === 'duplicate_package_template' ? { data: 'p2', error: null } : { data: false, error: null });
  assert.equal(await savePackage(sb, { name: 'П', workoutIds: ['w1', 'w1'], sessionsTotal: null, validDays: 14, note: '' }), 'p1');
  assert.deepEqual(sb.calls[0][1], { p_id: null, p_title: 'П', p_sessions_total: null, p_valid_days: 14, p_note: null, p_workout_ids: ['w1', 'w1'] });
  assert.equal(await setPackageActive(sb, 'p1', false), false);
  assert.deepEqual(sb.calls[1], ['set_package_template_active', { p_id: 'p1', p_active: false }]);
  assert.equal(await duplicatePackage(sb, 'p1'), 'p2');
  const bad = rpcSb(() => ({ data: null, error: { code: '42501', message: 'not your package' } }));
  const err = await duplicatePackage(bad, 'p1').catch((e) => e);
  assert.match(err.message, /только их автор-тренер/);
  assert.equal(err.cause.code, '42501');
});

test('listPackages: null before the migration (table missing), rows mapped after', async () => {
  const from = (res) => ({ from: () => ({ select: () => ({ order: async () => res }) }) });
  assert.equal(await listPackages(from({ data: null, error: { code: 'PGRST205', message: 'missing' } })), null);
  const list = await listPackages(from({ data: [{ id: 'p', title: 'T', sessions_total: 2, package_template_workouts: [] }], error: null }));
  assert.equal(list?.[0].name, 'T');
});

test('templateErrorMessage covers the codes', () => {
  assert.match(templateErrorMessage({ cause: { code: '23514' } }), /подходы 1–50/);
  assert.equal(templateErrorMessage({ cause: { code: '22023', message: 'title must be 1..120 characters' } }), 'title must be 1..120 characters');
  assert.equal(templateErrorMessage(new Error('сеть')), 'сеть');
});

test('packageFieldsFromForm: blanks are defaults, limits are checked', () => {
  assert.deepEqual(packageFieldsFromForm({ sessions: '', days: '', workouts: 3 }), { sessionsTotal: null, validDays: null, problem: '' });
  assert.deepEqual(packageFieldsFromForm({ sessions: ' 8 ', days: '14', workouts: 3 }), { sessionsTotal: 8, validDays: 14, problem: '' });
  assert.match(packageFieldsFromForm({ sessions: '0', workouts: 1 }).problem, /от 1 до 500/);
  assert.match(packageFieldsFromForm({ sessions: '2.5', workouts: 1 }).problem, /от 1 до 500/);
  assert.match(packageFieldsFromForm({ days: '731', workouts: 1 }).problem, /до 730/);
  assert.match(packageFieldsFromForm({ workouts: 0 }).problem, /хотя бы одну/);
});

test('packageTermsText: Russian plurals and «без срока»', () => {
  assert.equal(packageTermsText({ sessionsTotal: 1, validDays: 21 }), '1 занятие · 21 день');
  assert.equal(packageTermsText({ sessionsTotal: 3, validDays: 2 }), '3 занятия · 2 дня');
  assert.equal(packageTermsText({ sessionsTotal: 12, validDays: null }), '12 занятий · без срока');
});

const local = {
  workouts: [
    { id: 'tw1', title: 'Из каталога', exercises: [{ name: 'Присед', exerciseId: EX, sets: '4', reps: '10', weight: '60', note: '' }] },
    { id: 'tw2', title: 'Своя', exercises: [{ name: 'Своё', sets: '3', reps: '', weight: '', note: '' }] },
    { id: 'tw3', title: 'Старый формат', exercises: [['Жим', '4×10']] },
  ],
  packages: [
    { id: 'pt1', name: 'Хороший', workoutIds: ['tw1', 'tw1'], active: false },
    { id: 'pt2', name: 'Смешанный', workoutIds: ['tw1', 'tw2'] },
  ],
};

test('importPlan: only workouts with all exercises from the catalogue, only packages of those', () => {
  const plan = importPlan(local);
  assert.deepEqual(plan.workouts.map((w) => w.ok), [true, false, false]);
  assert.deepEqual(plan.packages.map((p) => p.ok), [true, false]);
  assert.equal(plan.movable, 1);
  assert.equal(importPlan({ workouts: [], packages: [] }).movable, 0);
});

test('importFromBrowser: a workout is saved once even when repeated; the package keeps the repeat and its switch', async () => {
  let n = 0;
  const sb = rpcSb((name) => ({ data: name === 'save_workout_template' ? `w${++n}` : name === 'save_package_template' ? 'p1' : false, error: null }));
  const r = await importFromBrowser(sb, local);
  assert.deepEqual(r, { workoutsMoved: 1, packagesMoved: 1, skippedWorkouts: ['Своя', 'Старый формат'], skippedPackages: ['Смешанный'] });
  assert.deepEqual(sb.calls.map((c) => c[0]), ['save_workout_template', 'save_package_template', 'set_package_template_active']);
  assert.deepEqual(sb.calls[1][1].p_workout_ids, ['w1', 'w1']);
  assert.equal(importResultText(r),
    'Перенесено: 1 тренировка, 1 пакет. Тренировки с упражнениями не из каталога остались в браузере: «Своя», «Старый формат». Пакеты с такими тренировками остались в браузере: «Смешанный».');
  assert.equal(importResultText({ workoutsMoved: 5, packagesMoved: 0, skippedWorkouts: [], skippedPackages: [] }), 'Перенесено: 5 тренировок, 0 пакетов.');
});

test('listWorkouts leaves out the constructor\'s draft', async () => {
  const rows = [{ id: 'd', title: 'Черновик', is_draft: true, workout_template_exercises: [] }, { id: 'w', title: 'Ноги', is_draft: false, workout_template_exercises: [] }];
  const sb = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }) }) };
  const { listWorkouts } = await import('../js/supabase/package-templates.js');
  assert.deepEqual((await listWorkouts(sb)).map((w) => w.id), ['w']);
});
