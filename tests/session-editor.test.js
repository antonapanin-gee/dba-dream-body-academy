// DBA-M06 task 3: open an assigned workout from the client card and edit it
// in place (update_assigned_session keeps the same session id).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  canEditSession, getSessionDetail, normalizeSessionDetail, sessionPayloadFromDraft, sessionToDraft, updateAssignedSession,
} from '../js/supabase/session-editor.js';
import { exercisePlanText, sessionDetailHtml, sessionStatusText } from '../js/supabase/session-view.js';
import { templatePayloadFromDraftExercises } from '../js/supabase/trainee-assign.js';

const RAW = {
  id: 's1', title: 'TEST ARms day', scheduled_on: '2026-12-20', status: 'planned', client_id: 'c1', trainer_id: 't1',
  session_exercises: [
    { id: 'se2', exercise_id: 'e2', name: 'Французский жим', position: 2, notes: null,
      session_sets: [{ set_number: 2, target_reps: 12, target_weight_kg: '20.00' }, { set_number: 1, target_reps: 12, target_weight_kg: '20.00' }] },
    { id: 'se1', exercise_id: 'e1', name: 'Сгибание рук', position: 1, notes: 'отдых 90 сек', recommendation: 'Локти прижаты',
      session_sets: [1, 2, 3, 4].map((n) => ({ set_number: n, target_reps: 10, target_weight_kg: '32.50', is_completed: false })) },
  ],
};

test('normalizeSessionDetail: exercises by position, sets by number', () => {
  const d = normalizeSessionDetail(RAW);
  assert.deepEqual(d.exercises.map((e) => e.id), ['se1', 'se2']);
  assert.deepEqual(d.exercises[1].sets.map((s) => s.set_number), [1, 2]);
  assert.equal(d.exercises[0].sets.length, 4);
  assert.deepEqual(normalizeSessionDetail(null).exercises, []);
});

test('getSessionDetail: one select of the session with exercises and sets', async () => {
  const sb = createFakeSupabase({ results: { 'from:workout_sessions': { data: RAW, error: null } } });
  const d = await getSessionDetail(sb, 's1');
  assert.equal(d.title, 'TEST ARms day');
  const call = sb.calls.find((c) => c.type === 'from');
  assert.equal(call.table, 'workout_sessions');
  const select = call.chain.find(([m]) => m === 'select')[1];
  assert.match(select, /session_exercises\(.*session_sets\(/);
  assert.deepEqual(call.chain.find(([m]) => m === 'eq'), ['eq', 'id', 's1']);
});

test('getSessionDetail: missing / invisible session is a readable error', async () => {
  const sb = createFakeSupabase({ results: { 'from:workout_sessions': { data: null, error: null } } });
  await assert.rejects(getSessionDetail(sb, 's404'), /не найдена/);
  await assert.rejects(getSessionDetail(sb, ''), /Не указана/);
});

test('canEditSession: planned and no completed set', () => {
  const d = normalizeSessionDetail(RAW);
  assert.equal(canEditSession(d), true);
  assert.equal(canEditSession({ ...d, status: 'in_progress' }), false);
  assert.equal(canEditSession({ ...d, status: 'completed' }), false);
  const logged = normalizeSessionDetail(structuredClone(RAW));
  logged.exercises[0].sets[0].is_completed = true;
  assert.equal(canEditSession(logged), false);
  assert.equal(canEditSession(null), false);
});

test('sessionToDraft -> sessionPayloadFromDraft round trip', () => {
  const draft = sessionToDraft(normalizeSessionDetail(RAW));
  assert.equal(draft.title, 'TEST ARms day');
  assert.equal(draft.scheduledOn, '2026-12-20');
  assert.deepEqual(draft.exercises[0], { name: 'Сгибание рук', sets: '4', reps: '10', weight: '32.5', note: 'отдых 90 сек', recommendation: 'Локти прижаты', videoUrl: '', exerciseId: 'e1' });
  // The trainer adds one exercise from the catalogue.
  draft.exercises.push({ name: 'Молотки', exerciseId: 'e3', sets: '2', reps: '15', weight: '', note: '', recommendation: '', videoUrl: 'https://youtu.be/abcDEF12345' });
  assert.deepEqual(sessionPayloadFromDraft(draft.exercises), [
    { exercise_id: 'e1', sets: 4, reps: 10, weight_kg: 32.5, notes: 'отдых 90 сек', recommendation: 'Локти прижаты' },
    { exercise_id: 'e2', sets: 2, reps: 12, weight_kg: 20, notes: null },
    { exercise_id: 'e3', sets: 2, reps: 15, weight_kg: null, notes: null, video_url: 'https://youtu.be/abcDEF12345' },
  ]);
});

test('recommendation: kept per exercise, sent only when filled, at most 1000 characters (правка 3в)', () => {
  const [a, b] = templatePayloadFromDraftExercises([
    { name: 'Жим', exerciseId: 'e1', sets: '3', recommendation: '  Лопатки сведены ' },
    { name: 'Тяга', exerciseId: 'e2', sets: '3', recommendation: '   ' },
  ]);
  assert.equal(a.recommendation, 'Лопатки сведены');
  assert.ok(!('recommendation' in b));
  assert.throws(() => templatePayloadFromDraftExercises([{ name: 'Жим', exerciseId: 'e1', recommendation: 'я'.repeat(1001) }]), /не больше 1000/);
  assert.equal(normalizeSessionDetail(RAW).exercises[0].recommendation, 'Локти прижаты');
  assert.equal(normalizeSessionDetail(RAW).exercises[1].recommendation, null);
  const html = sessionDetailHtml(normalizeSessionDetail(RAW), { backHref: '#/x', backLabel: 'x' });
  assert.match(html, /<div class="session-ex-rec"><b>Рекомендация тренера:<\/b> Локти прижаты<\/div>/);
  assert.equal(html.match(/session-ex-rec/g)?.length, 1);
});

test('sessionPayloadFromDraft: catalogue only; blank blocks skipped; kept rows by name', () => {
  assert.throws(() => sessionPayloadFromDraft([{ name: 'Свободный текст', sets: '3' }]), /не выбрано из каталога/);
  assert.throws(() => sessionPayloadFromDraft([{ name: '  ' }]), /хотя бы одно/);
  assert.throws(() => sessionPayloadFromDraft([{ name: 'X', exerciseId: 'e1', sets: '0' }]), /от 1 до 50/);
  assert.throws(() => sessionPayloadFromDraft(Array.from({ length: 51 }, () => ({ name: 'X', exerciseId: 'e1' }))), /50/);
  // A row whose catalogue exercise was deleted is kept while its name is unchanged…
  assert.deepEqual(sessionPayloadFromDraft([{ name: 'Молотки', keptName: 'Молотки', sets: '3', reps: '12' }]),
    [{ exercise_id: null, name: 'Молотки', sets: 3, reps: 12, weight_kg: null, notes: null }]);
  // …and refused once the trainer types another name.
  assert.throws(() => sessionPayloadFromDraft([{ name: 'Молотки 2', keptName: 'Молотки', sets: '3' }]), /не выбрано из каталога/);
});

test('weight «60 кг» from the constructor placeholder is accepted', () => {
  assert.equal(templatePayloadFromDraftExercises([{ name: 'X', exerciseId: 'e1', weight: '60 кг' }])[0].target_weight_kg, 60);
  assert.equal(templatePayloadFromDraftExercises([{ name: 'X', exerciseId: 'e1', weight: '32,5кг' }])[0].target_weight_kg, 32.5);
  assert.throws(() => templatePayloadFromDraftExercises([{ name: 'X', exerciseId: 'e1', weight: 'много' }]), /Вес/);
});

test('updateAssignedSession: calls the RPC with the SAME session id', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:update_assigned_session': { data: { session_id: 's1', title: 'Т', exercises: 1 }, error: null } } });
  const res = await updateAssignedSession(sb, {
    sessionId: 's1', title: '  Руки   — правка ', scheduledOn: '2026-12-21',
    exercises: [{ name: 'Сгибание рук', exerciseId: 'e1', sets: '4', reps: '10', weight: '32,5', note: '' }],
  });
  assert.equal(res.session_id, 's1');
  const call = sb.calls.find((c) => c.type === 'rpc');
  assert.equal(call.fn, 'update_assigned_session');
  assert.deepEqual(call.args, {
    p_session_id: 's1', p_title: 'Руки — правка', p_scheduled_on: '2026-12-21',
    p_exercises: [{ exercise_id: 'e1', sets: 4, reps: 10, weight_kg: 32.5, notes: null }],
  });
});

test('updateAssignedSession: validation and readable database errors', async () => {
  const ok = [{ name: 'A', exerciseId: 'e1' }];
  const sb0 = createFakeSupabase();
  await assert.rejects(updateAssignedSession(sb0, { sessionId: 's1', title: ' ', exercises: ok }), /название/);
  await assert.rejects(updateAssignedSession(sb0, { sessionId: 's1', title: 'T', scheduledOn: '21.12', exercises: ok }), /Дата/);
  assert.equal(sb0.calls.length, 0, 'nothing is sent for an invalid form');
  /** @type {Array<[string, RegExp]>} */
  const cases = [['42501', /активный тренер/], ['55000', /уже начата или выполнена/], ['P0002', /каталоге/]];
  for (const [code, re] of cases) {
    const sb = createFakeSupabase({ results: { 'rpc:update_assigned_session': { data: null, error: { code, message: 'x' } } } });
    await assert.rejects(updateAssignedSession(sb, { sessionId: 's1', title: 'T', exercises: ok }), re);
  }
});

test('session view: plan text, escaping, edit button only when allowed', () => {
  const d = normalizeSessionDetail(RAW);
  assert.equal(exercisePlanText(d.exercises[0]), '4 × 10 · 32,5 кг');
  assert.equal(exercisePlanText({ sets: [{ target_reps: 10, target_weight_kg: null }, { target_reps: 8, target_weight_kg: null }] }), '2 × 10/8');
  assert.equal(sessionStatusText('planned'), 'запланирована');
  const html = sessionDetailHtml({ ...d, title: '<b>x</b>' }, { canEdit: true, backHref: '#/trainees/c1', backLabel: '← Карточка клиента' });
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /data-session-edit/);
  assert.match(html, /Сгибание рук/);
  assert.match(html, /отдых 90 сек/);
  assert.match(html, /href="#\/trainees\/c1"/);
  const locked = sessionDetailHtml(d, { canEdit: false, lockedNote: 'Клиент уже начал', backHref: '#/client', backLabel: '← Моя карточка' });
  assert.doesNotMatch(locked, /data-session-edit/);
  assert.match(locked, /Клиент уже начал/);
  const empty = sessionDetailHtml({ ...d, exercises: [] }, { backHref: '#/client', backLabel: 'x' });
  assert.match(empty, /пока нет упражнений/);
});

test('session view: logged facts of completed sets', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  Object.assign(d.exercises[0].sets[0], { is_completed: true, reps: 10, weight_kg: '30.00' });
  assert.match(sessionDetailHtml(d, { backHref: '#/client', backLabel: 'x' }), /Факт: 10 × 30 кг/);
});
