// DBA-M06/M08/M12 правка 3: the client runs a workout — exercise screen,
// fact per set, rest timer, «В прошлый раз», questionnaire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import { normalizeSessionDetail } from '../js/supabase/session-editor.js';
import {
  REST_PRESETS, canRunSession, completeMySession, exerciseNeighbours, exerciseProgress, factForTick, formatRest,
  getLastExerciseFact, parseSetFact, questionnaireProblem, restPreset, restTimerState, saveSetFact, sessionProgress,
  startMySession,
} from '../js/supabase/session-run.js';
import {
  exerciseHref, exerciseRunHtml, feedbackHtml, lastFactHtml, questionnaireHtml, restTimerHtml, runSessionHtml, setFactText,
} from '../js/supabase/session-run-view.js';
import { sessionDetailHtml } from '../js/supabase/session-view.js';
import { getWorkoutNotification, workoutNotificationText } from '../js/supabase/notifications.js';

const RAW = {
  id: 's1', title: 'TEST ARms day', scheduled_on: '2026-12-20', status: 'planned', client_id: 'c1', trainer_id: 't1',
  session_exercises: [
    { id: 'se1', exercise_id: 'e1', name: 'Сгибание рук', position: 1, notes: 'отдых 90 сек', recommendation: 'Локти <прижаты>',
      session_sets: [1, 2, 3].map((n) => ({ id: 'st' + n, set_number: n, target_reps: 10, target_weight_kg: '12.50', is_completed: false })) },
    { id: 'se2', exercise_id: 'e2', name: 'Французский жим', position: 2, notes: null,
      session_sets: [1, 2, 3].map((n) => ({ id: 'sf' + n, set_number: n, target_reps: null, target_weight_kg: null, is_completed: false })) },
    { id: 'se3', exercise_id: 'e3', name: 'Молотки', position: 3, notes: null, session_sets: [] },
  ],
};
const REST = { preset: 90, running: false, done: false, text: '1:30' };

test('rest timer: presets 60/90/120, format, state over time', () => {
  assert.deepEqual([...REST_PRESETS], [60, 90, 120]);
  assert.equal(restPreset('60'), 60);
  assert.equal(restPreset(45), 90, 'unknown preset falls back to 90');
  assert.equal(formatRest(90), '1:30');
  assert.equal(formatRest(5), '0:05');
  assert.equal(formatRest(-3), '0:00');
  const t0 = 1_000_000;
  const timer = { endsAt: t0 + 60_000, duration: 60 };
  assert.deepEqual(restTimerState(timer, t0), { running: true, done: false, remaining: 60, text: '1:00' });
  assert.equal(restTimerState(timer, t0 + 30_500).text, '0:30');
  assert.deepEqual(restTimerState(timer, t0 + 61_000), { running: false, done: true, remaining: 0, text: '0:00' });
  assert.equal(restTimerState({ endsAt: null, duration: 120 }, t0).running, false);
});

test('parseSetFact / factForTick: comma decimals, ranges, empty = plan', () => {
  assert.deepEqual(parseSetFact({ reps: ' 8 ', weight: '32,5' }), { reps: 8, weight_kg: 32.5 });
  assert.deepEqual(parseSetFact({ reps: '', weight: '' }), { reps: null, weight_kg: null });
  assert.throws(() => parseSetFact({ reps: '8.5' }), /целое/);
  assert.throws(() => parseSetFact({ reps: '-1' }), /целое/);
  assert.throws(() => parseSetFact({ weight: 'abc' }), /Вес/);
  assert.throws(() => parseSetFact({ weight: '1001' }), /Вес/);
  const set = { target_reps: 10, target_weight_kg: '12.50' };
  assert.deepEqual(factForTick(set, {}), { reps: 10, weight_kg: 12.5 }, 'ticked without typing = as planned');
  assert.deepEqual(factForTick(set, { reps: '9' }), { reps: 9, weight_kg: 12.5 });
  assert.deepEqual(factForTick({ target_reps: null, target_weight_kg: null }, {}), { reps: null, weight_kg: null });
});

test('progress, neighbours, who can run', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  d.exercises[0].sets[0].is_completed = true;
  assert.deepEqual(exerciseProgress(d.exercises[0]), { done: 1, total: 3, complete: false });
  assert.deepEqual(exerciseProgress(d.exercises[2]), { done: 0, total: 0, complete: false });
  assert.deepEqual(sessionProgress(d), { done: 1, total: 6, exercisesDone: 0, exercises: 3 });
  assert.deepEqual(exerciseNeighbours(d, 'se1'), { index: 0, prev: null, next: 'se2' });
  assert.deepEqual(exerciseNeighbours(d, 'se3'), { index: 2, prev: 'se2', next: null });
  assert.equal(exerciseNeighbours(d, 'zzz').index, -1);
  assert.equal(canRunSession(d), true);
  assert.equal(canRunSession({ status: 'in_progress' }), true);
  assert.equal(canRunSession({ status: 'completed' }), false);
  assert.equal(canRunSession(null), false);
});

test('normalizeSessionDetail keeps set ids and the questionnaire', () => {
  const d = normalizeSessionDetail({ ...RAW, status: 'completed', energy_level: 4, fatigue_level: 2, next_load: 'harder', client_notes: 'ок' });
  assert.equal(d.exercises[0].sets[0].id, 'st1');
  assert.deepEqual(d.feedback, { energy: 4, fatigue: 2, next_load: 'harder', notes: 'ок', effort: null });
  assert.equal(normalizeSessionDetail(RAW).feedback, null, 'no questionnaire yet');
});

test('questionnaireProblem: 1..5 scales, next load, comment length', () => {
  const ok = { energy: '4', fatigue: 3, nextLoad: 'same', notes: '' };
  assert.equal(questionnaireProblem(ok), '');
  assert.match(questionnaireProblem({ ...ok, energy: '' }), /энергию/);
  assert.match(questionnaireProblem({ ...ok, energy: 6 }), /энергию/);
  assert.match(questionnaireProblem({ ...ok, fatigue: 0 }), /усталость/);
  assert.match(questionnaireProblem({ ...ok, nextLoad: 'more' }), /нагрузка/);
  assert.match(questionnaireProblem({ ...ok, notes: 'x'.repeat(2001) }), /2000/);
});

test('saveSetFact: updates the set by id with the fact and the tick', async () => {
  const sb = createFakeSupabase({ results: { 'from:session_sets': { data: { id: 'st1', reps: 9, weight_kg: 12.5, is_completed: true }, error: null } } });
  const row = await saveSetFact(sb, { setId: 'st1', reps: '9', weight: 12.5 });
  assert.equal(row.reps, 9);
  const call = sb.calls[0];
  assert.equal(call.table, 'session_sets');
  assert.deepEqual(call.chain.find((c) => c[0] === 'update'), ['update', { reps: 9, weight_kg: 12.5, is_completed: true }]);
  assert.deepEqual(call.chain.find((c) => c[0] === 'eq'), ['eq', 'id', 'st1']);
  await assert.rejects(saveSetFact(sb, { setId: 'st1', reps: 'x' }), /Повторы/);
  await assert.rejects(saveSetFact(sb, { setId: '' }), /подход/);
  assert.equal(sb.calls.length, 1, 'invalid input is not sent');
  const denied = createFakeSupabase({ results: { 'from:session_sets': { data: null, error: { code: '42501', message: 'denied' } } } });
  await assert.rejects(saveSetFact(denied, { setId: 'st1' }), /только клиент/);
});

test('startMySession: planned -> in_progress once; a running workout is left alone', async () => {
  const sb = createFakeSupabase({ results: { 'from:workout_sessions': { data: { id: 's1', status: 'in_progress' }, error: null } } });
  assert.equal(await startMySession(sb, { id: 's1', status: 'planned' }), 'in_progress');
  const chain = sb.calls[0].chain;
  assert.deepEqual(chain.find((c) => c[0] === 'update'), ['update', { status: 'in_progress' }]);
  assert.ok(chain.some((c) => c[0] === 'eq' && c[1] === 'status' && c[2] === 'planned'), 'only a planned workout is started');
  assert.equal(await startMySession(sb, { id: 's1', status: 'in_progress' }), 'in_progress');
  assert.equal(sb.calls.length, 1);
});

test('completeMySession: one RPC with the questionnaire; readable errors', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:complete_my_session': { data: { session_id: 's1', completed_sets: 2 }, error: null } } });
  const res = await completeMySession(sb, { sessionId: 's1', energy: '4', fatigue: '2', nextLoad: 'harder', notes: '  Тяжело на последнем  ' });
  assert.equal(res.completed_sets, 2);
  assert.deepEqual(sb.calls[0].args, { p_session_id: 's1', p_energy: 4, p_fatigue: 2, p_next_load: 'harder', p_notes: 'Тяжело на последнем' });
  const sb0 = createFakeSupabase();
  await assert.rejects(completeMySession(sb0, { sessionId: 's1', energy: '', fatigue: 2, nextLoad: 'same' }), /энергию/);
  assert.equal(sb0.calls.length, 0);
  const cases = [
    [{ code: '55000', message: 'this workout is already finished' }, /уже завершена/],
    [{ code: '22023', message: 'mark at least one set before finishing' }, /хотя бы один/],
    [{ code: '42501', message: 'only the client' }, /только клиент/],
  ];
  for (const [error, re] of cases) {
    const sbe = createFakeSupabase({ results: { 'rpc:complete_my_session': { data: null, error } } });
    await assert.rejects(completeMySession(sbe, { sessionId: 's1', energy: 3, fatigue: 3, nextLoad: 'same' }), re);
  }
});

test('getLastExerciseFact: sorted sets or null', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:get_last_exercise_fact': { data: {
    on: '2026-12-11', done_at: null, sets: [{ set_number: 2, reps: 9, weight_kg: '62.5' }, { set_number: 1, reps: 10, weight_kg: 60 }],
  }, error: null } } });
  const f = await getLastExerciseFact(sb, 'se1');
  assert.deepEqual(f?.sets, [{ set_number: 1, reps: 10, weight_kg: 60, rpe: null }, { set_number: 2, reps: 9, weight_kg: 62.5, rpe: null }]);
  assert.deepEqual(sb.calls[0].args, { p_session_exercise_id: 'se1' });
  assert.equal(await getLastExerciseFact(createFakeSupabase(), 'se1'), null);
  assert.equal(await getLastExerciseFact(sb, ''), null);
});

test('runSessionHtml: every exercise is a link to its screen; finish appears after a set', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  let html = runSessionHtml(d, { backHref: '#/client', backLabel: '← Моя карточка' });
  for (const id of ['se1', 'se2', 'se3']) assert.ok(html.includes(`href="${exerciseHref('s1', id)}"`), id);
  assert.match(html, /3 × —/);
  assert.match(html, /есть рекомендация тренера/);
  assert.doesNotMatch(html, /data-session-finish/);
  assert.match(html, /появится после первого отмеченного подхода/);
  d.exercises[0].sets[0].is_completed = true;
  html = runSessionHtml(d, { backHref: '#/client', backLabel: 'x' });
  assert.match(html, /data-session-finish/);
  assert.match(html, /Сделано подходов: 1 из 6/);
  html = runSessionHtml(d, { backHref: '#/client', backLabel: 'x', finishing: true, finishDraft: { energy: '4', nextLoad: 'same' } });
  assert.match(html, /id="session-finish-form"/);
  assert.match(html, /name="finish-energy" value="4" checked/);
  assert.match(html, /name="finish-next" value="same" checked/);
});

test('runSessionHtml: a completed workout shows the client their answers, no finish button', () => {
  const d = normalizeSessionDetail({ ...RAW, status: 'completed', energy_level: 5, fatigue_level: 3, next_load: 'harder', client_notes: '<ok>' });
  const html = runSessionHtml(d, { backHref: '#/client', backLabel: 'x' });
  assert.doesNotMatch(html, /data-session-finish|session-finish-form/);
  assert.match(html, /Ваш отзыв/);
  assert.match(html, /5 из 5/);
  assert.match(html, /Тяжелее/);
  assert.match(html, /&lt;ok&gt;/);
});

test('exerciseRunHtml: plan, recommendation, last time, inputs per set, timer, neighbours', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 9, weight_kg: 12.5 };
  const last = { status: 'ready', fact: { on: '2026-12-11', done_at: null, sets: [{ set_number: 1, reps: 10, weight_kg: 10 }] } };
  const html = exerciseRunHtml(d, 'se1', { last: /** @type {any} */ (last), rest: REST, inputs: { st2: { reps: '7' } } });
  assert.match(html, /Упражнение 1 из 3/);
  assert.match(html, /План тренера<\/span><b>3 × 10 · 12,5 кг<\/b>/);
  assert.match(html, /Рекомендация тренера:<\/b> Локти &lt;прижаты&gt;/);
  assert.match(html, /В прошлый раз/);
  assert.match(html, /10 × 10 кг/);
  assert.match(html, /data-set-reps="st1" value="9"/);
  assert.match(html, /data-set-reps="st2" value="7"/, 'typed but not ticked values survive a re-render');
  assert.match(html, /data-set-undo="st1"/);
  assert.match(html, /data-set-done="st2"/);
  assert.match(html, /placeholder="10"/);
  assert.match(html, /data-rest-preset="60"/);
  assert.match(html, /data-rest-preset="90" aria-pressed="true"/);
  assert.match(html, /data-ex-next/);
  assert.doesNotMatch(html, /data-ex-prev/);
  const lastEx = exerciseRunHtml(d, 'se3', { last: { status: 'ready', fact: null }, rest: REST });
  assert.match(lastEx, /Тренер не задал подходы/);
  assert.match(lastEx, /data-ex-prev/);
  assert.match(lastEx, /К завершению тренировки/);
  assert.match(lastEx, /ещё не выполняли/);
  assert.match(exerciseRunHtml(d, 'nope', { last: { status: 'idle', fact: null }, rest: REST }), /Упражнение не найдено/);
});

test('exerciseRunHtml: a finished workout is read-only (no inputs to edit, no timer)', () => {
  const d = normalizeSessionDetail({ ...RAW, status: 'completed' });
  const html = exerciseRunHtml(d, 'se1', { last: { status: 'ready', fact: null }, rest: REST });
  assert.doesNotMatch(html, /data-set-done|data-rest-timer/);
  assert.match(html, /data-set-reps="st1" value="" placeholder="10" [^>]*disabled/);
});

test('small views: last fact states, timer, set text, questionnaire busy', () => {
  assert.match(lastFactHtml({ status: 'loading', fact: null }), /Загрузка/);
  assert.match(lastFactHtml({ status: 'error', fact: null }), /Не удалось/);
  assert.match(restTimerHtml({ preset: 60, running: true, done: false, text: '0:42' }), /data-rest-stop[\s\S]*0:42|0:42[\s\S]*data-rest-stop/);
  assert.match(restTimerHtml({ preset: 60, running: false, done: true, text: '1:00' }), /Отдых окончен/);
  assert.equal(setFactText({ reps: 10, weight_kg: '32.50' }), '10 × 32,5 кг');
  assert.equal(setFactText({ reps: null, weight_kg: null }), '— × —');
  assert.match(questionnaireHtml({}, { busy: true }), /Отправляем…/);
  assert.equal(feedbackHtml(null), '');
});

test('trainer view: the completed workout shows the fact and the client feedback', () => {
  const d = normalizeSessionDetail({ ...RAW, status: 'completed', energy_level: 2, fatigue_level: 5, next_load: 'easier', client_notes: 'Колено' });
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 9, weight_kg: 12.5 };
  const html = sessionDetailHtml(d, { backHref: '#/x', backLabel: 'x' });
  assert.match(html, /Факт: 9 × 12,5 кг/);
  assert.match(html, /Отзыв клиента после тренировки/);
  assert.match(html, /Легче/);
  assert.match(html, /Колено/);
  assert.doesNotMatch(sessionDetailHtml(normalizeSessionDetail(RAW), { backHref: '#/x', backLabel: 'x' }), /Отзыв клиента/);
});

test('workout notification toast: client name and title', async () => {
  const sb = createFakeSupabase({ results: {
    'from:workout_sessions': { data: { id: 's1', title: 'Ноги', client_id: 'c1' }, error: null },
    'from:profiles': { data: { full_name: 'Анна' }, error: null },
  } });
  const w = await getWorkoutNotification(sb, { kind: 'workout_completed', workout_session_id: 's1' });
  assert.deepEqual(w, { clientName: 'Анна', title: 'Ноги', sessionId: 's1', clientId: 'c1' });
  assert.equal(workoutNotificationText(w), 'Клиент Анна выполнил тренировку «Ноги»');
  assert.equal(workoutNotificationText(null), 'Клиент выполнил тренировку');
  assert.equal(await getWorkoutNotification(sb, { kind: 'message', workout_session_id: 's1' }), null);
});
test('M06: only a running compact timer offers extra time',()=>{
  const rest={preset:90,running:true,done:false,text:'1:20'};
  assert.match(restTimerHtml(rest,true),/extendRest.*Пропустить/);
  assert.doesNotMatch(restTimerHtml(rest),/extendRest/);
  assert.doesNotMatch(restTimerHtml({...rest,running:false},true),/extendRest/);
});
