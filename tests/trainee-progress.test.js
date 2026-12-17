import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import { getTraineeProgress, normalizeProgress } from '../js/supabase/trainee-progress.js';
import { assignTemplate, listAssignableTemplates, templatePayloadFromDraftExercises } from '../js/supabase/trainee-assign.js';

test('normalizeProgress: empty payload gets every section', () => {
  const p = normalizeProgress(null);
  assert.deepEqual(p.weight, []);
  assert.deepEqual(p.upcoming, []);
  assert.deepEqual(p.recent, []);
  assert.deepEqual(p.weeks, []);
  assert.deepEqual(p.working_weights, { default_exercise_id: null, exercises: [] });
  assert.equal(p.streak_weeks, 0);
  assert.equal(p.last_activity_at, null);
});

test('normalizeProgress: a full payload passes through', () => {
  const raw = {
    client_id: 'c1',
    weight: [{ measured_at: '2026-12-01', weight_kg: 90 }],
    upcoming: [{ id: 's1' }],
    recent: [{ id: 's0' }],
    weeks: [{ week_start: '2026-12-14', tonnage_kg: 100 }],
    working_weights: { default_exercise_id: 'e1', exercises: [{ exercise_id: 'e1', points: [] }] },
    streak_weeks: 3,
    last_activity_at: '2026-12-16T19:00:00Z',
  };
  const p = normalizeProgress(raw);
  assert.equal(p.client_id, 'c1');
  assert.equal(p.streak_weeks, 3);
  assert.equal(p.working_weights.default_exercise_id, 'e1');
  assert.equal(p.weeks.length, 1);
});

test('getTraineeProgress: calls the RPC with the client id', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:get_trainee_progress': { data: { client_id: 'c9', streak_weeks: 1 }, error: null } } });
  const p = await getTraineeProgress(sb, 'c9');
  assert.equal(p.client_id, 'c9');
  const call = sb.calls.find((c) => c.type === 'rpc');
  assert.equal(call.fn, 'get_trainee_progress');
  assert.deepEqual(call.args, { p_client_id: 'c9' });
});

test('listAssignableTemplates: drafts and empty templates are filtered out', async () => {
  const sb = createFakeSupabase({
    results: {
      'from:workout_templates': {
        data: [
          { id: 't1', title: 'Силовая', is_draft: false, workout_template_exercises: [{ id: 'x' }, { id: 'y' }] },
          { id: 't2', title: 'Черновик', is_draft: true, workout_template_exercises: [{ id: 'x' }] },
          { id: 't3', title: 'Пустая', is_draft: false, workout_template_exercises: [] },
        ],
        error: null,
      },
    },
  });
  const list = await listAssignableTemplates(sb);
  assert.deepEqual(list, [{ id: 't1', title: 'Силовая', exercises: 2 }]);
});

test('assignTemplate: validates input and calls create_session_from_template', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:create_session_from_template': { data: 'session-1', error: null } } });
  await assert.rejects(() => assignTemplate(sb, { templateId: '', clientId: 'c1', scheduledOn: '2026-12-20' }), /Выберите тренировку/);
  await assert.rejects(() => assignTemplate(sb, { templateId: 't1', clientId: 'c1', scheduledOn: '20.12.2026' }), /дату/);
  const id = await assignTemplate(sb, { templateId: 't1', clientId: 'c1', scheduledOn: '2026-12-20' });
  assert.equal(id, 'session-1');
  const call = sb.calls.find((c) => c.type === 'rpc');
  assert.deepEqual(call.args, { p_template_id: 't1', p_client_id: 'c1', p_scheduled_on: '2026-12-20', p_plan_id: null });
});

test('templatePayloadFromDraftExercises: converts constructor strings', () => {
  const rows = templatePayloadFromDraftExercises([
    { exerciseId: 'e1', name: 'Жим лёжа', sets: '4', reps: '10', weight: '60,5', note: '  медленно ' },
    { exerciseId: 'e2', name: 'Присед', sets: '', reps: '', weight: '', note: '' },
    { name: '   ' },
  ]);
  assert.deepEqual(rows, [
    { exercise_id: 'e1', target_sets: 4, target_reps: 10, target_weight_kg: 60.5, notes: 'медленно' },
    { exercise_id: 'e2', target_sets: 3, target_reps: null, target_weight_kg: null, notes: null },
  ]);
});

test('templatePayloadFromDraftExercises: refuses hand-typed exercises and bad numbers', () => {
  assert.throws(
    () => templatePayloadFromDraftExercises([{ name: 'Отжимания', sets: '3', reps: '15', weight: '', note: '' }]),
    /не выбрано из каталога/,
  );
  assert.throws(
    () => templatePayloadFromDraftExercises([{ exerciseId: 'e1', name: 'Жим', sets: 'три', reps: '', weight: '', note: '' }]),
    /целым/,
  );
  assert.throws(() => templatePayloadFromDraftExercises([]), /хотя бы одно/);
});
