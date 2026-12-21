// Раунд 4, этап 1 (owner-approved 2026-12-21): RPE of a set and of the workout (пункт 8);
// «Было …» under every set and plan → fact per set (пункт 1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import { normalizeSessionDetail } from '../js/supabase/session-editor.js';
import {
  SESSION_RPE_OPTIONS, SET_RPE_OPTIONS, completeMySession, getLastExerciseFact, lastSetFor, parseRpe, questionnaireProblem,
  rpeText, saveSetFact, setTrend,
} from '../js/supabase/session-run.js';
import { exerciseRunHtml, questionnaireHtml, runSessionHtml, setWasText } from '../js/supabase/session-run-view.js';
import { feedbackHtml, repsWeightText, sessionDetailHtml, setCompareHtml } from '../js/supabase/session-view.js';

const REST = { preset: 90, running: false, done: false, text: '1:30' };
const RAW = {
  id: 's1', title: 'Грудь', scheduled_on: '2026-12-20', status: 'in_progress', client_id: 'c1', trainer_id: 't1',
  session_exercises: [
    { id: 'se1', exercise_id: 'e1', name: 'Жим лёжа', position: 1, notes: null,
      session_sets: [1, 2, 3].map((n) => ({ id: 'st' + n, set_number: n, target_reps: 8, target_weight_kg: '35.00', reps: null, weight_kg: null, rpe: null, is_completed: false })) },
  ],
};
const LAST = { status: 'ready', fact: { on: '2026-12-13', done_at: null, sets: [
  { set_number: 1, reps: 8, weight_kg: 37.5, rpe: 8 }, { set_number: 2, reps: 7, weight_kg: 37.5, rpe: null },
] } };

test('parseRpe / rpeText: 1..10, halves for a set, whole numbers for the workout', () => {
  assert.equal(parseRpe(''), null);
  assert.equal(parseRpe(null), null);
  assert.equal(parseRpe('8'), 8);
  assert.equal(parseRpe('9,5'), 9.5);
  assert.throws(() => parseRpe('7.3'), /0,5/);
  assert.throws(() => parseRpe(11), /от 1 до 10/);
  assert.throws(() => parseRpe(0), /от 1 до 10/);
  assert.throws(() => parseRpe('8.5', { whole: true }), /целое/);
  assert.equal(parseRpe('7', { whole: true }), 7);
  assert.equal(rpeText(9.5), 'RPE 9,5');
  assert.equal(rpeText('8.0'), 'RPE 8');
  assert.equal(rpeText(null), '');
  assert.ok(SET_RPE_OPTIONS.every((v) => parseRpe(v) === v));
  assert.ok(SESSION_RPE_OPTIONS.every((v) => parseRpe(v, { whole: true }) === v));
  assert.deepEqual([SESSION_RPE_OPTIONS[0], SESSION_RPE_OPTIONS.at(-1)], [1, 10]);
});

test('setTrend: weight decides first, then reps; nothing to compare = null', () => {
  const s = (o) => ({ target_reps: 8, target_weight_kg: '35.00', reps: 8, weight_kg: 35, is_completed: true, ...o });
  assert.equal(setTrend(s({ weight_kg: 37.5 })), 'up');
  assert.equal(setTrend(s({ weight_kg: 30 })), 'down');
  assert.equal(setTrend(s({ reps: 10 })), 'up');
  assert.equal(setTrend(s({ reps: 6 })), 'down');
  assert.equal(setTrend(s({ weight_kg: 37.5, reps: 6 })), 'up', 'more weight wins over fewer reps');
  assert.equal(setTrend(s({})), 'same');
  assert.equal(setTrend(s({ target_weight_kg: null, weight_kg: 50, reps: 9 })), 'up', 'reps only when no weight was planned');
  assert.equal(setTrend(s({ target_reps: null, target_weight_kg: null })), null, 'no plan');
  assert.equal(setTrend(s({ is_completed: false })), null, 'not done yet');
});

test('setCompareHtml / repsWeightText: plan → fact, arrow, RPE', () => {
  assert.equal(repsWeightText(8, '37.50'), '8 × 37,5 кг');
  assert.equal(repsWeightText(null, null), '— × —');
  const up = setCompareHtml({ target_reps: 8, target_weight_kg: '35.00', reps: 8, weight_kg: 37.5, rpe: 8, is_completed: true });
  assert.match(up, /data-trend="up"/);
  assert.match(up, /план 8 × 35 кг → факт 8 × 37,5 кг <b class="set-trend" aria-label="больше плана">↑<\/b> · RPE 8/);
  const noPlan = setCompareHtml({ target_reps: null, target_weight_kg: null, reps: 9, weight_kg: null, is_completed: true });
  assert.match(noPlan, /^<span class="set-compare" data-set-compare data-trend="">факт 9 × —<\/span>$/);
  assert.match(setCompareHtml({ target_reps: 8, target_weight_kg: 35, reps: 8, weight_kg: 35, is_completed: true }), /aria-label="как в плане">=</);
});

test('setWasText / lastSetFor: the same set of the last time', () => {
  assert.equal(setWasText(/** @type {any} */ (LAST), 1), 'Было 8 × 37,5 кг · RPE 8');
  assert.equal(setWasText(/** @type {any} */ (LAST), 2), 'Было 7 × 37,5 кг');
  assert.equal(setWasText(/** @type {any} */ (LAST), 3), '', 'fewer sets last time');
  assert.equal(setWasText({ status: 'loading', fact: null }, 1), '');
  assert.equal(setWasText({ status: 'ready', fact: null }, 1), '');
  assert.equal(lastSetFor(null, 1), null);
});

test('saveSetFact: RPE is sent only when given; empty clears it', async () => {
  const ok = { data: { id: 'st1', reps: 8, weight_kg: 37.5, rpe: 8, is_completed: true }, error: null };
  const sb = createFakeSupabase({ results: { 'from:session_sets': ok } });
  await saveSetFact(sb, { setId: 'st1', reps: 8, weight: 37.5, rpe: '8' });
  assert.deepEqual(sb.calls[0].chain.find((c) => c[0] === 'update'), ['update', { reps: 8, weight_kg: 37.5, is_completed: true, rpe: 8 }]);
  assert.ok(sb.calls[0].chain.some((c) => c[0] === 'select' && /rpe/.test(c[1])));
  await saveSetFact(sb, { setId: 'st1', reps: 8, weight: 37.5, rpe: '' });
  assert.deepEqual(sb.calls[1].chain.find((c) => c[0] === 'update')[1].rpe, null, 'empty choice clears the RPE');
  await saveSetFact(sb, { setId: 'st1', reps: 8, weight: 37.5 });
  assert.equal('rpe' in sb.calls[2].chain.find((c) => c[0] === 'update')[1], false, 'no RPE given = left as stored');
  assert.ok(!/rpe/.test(sb.calls[2].chain.find((c) => c[0] === 'select')[1]));
  await assert.rejects(saveSetFact(sb, { setId: 'st1', rpe: '11' }), /RPE/);
  assert.equal(sb.calls.length, 3, 'invalid RPE is not sent');
});

test('completeMySession: p_effort only when the workout RPE is given', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:complete_my_session': { data: { session_id: 's1', completed_sets: 2 }, error: null } } });
  await completeMySession(sb, { sessionId: 's1', energy: 4, fatigue: 3, nextLoad: 'same', effort: '8' });
  assert.equal(sb.calls[0].args.p_effort, 8);
  await completeMySession(sb, { sessionId: 's1', energy: 4, fatigue: 3, nextLoad: 'same', effort: '' });
  assert.equal('p_effort' in sb.calls[1].args, false, 'no RPE = the five-argument call');
  await assert.rejects(completeMySession(sb, { sessionId: 's1', energy: 4, fatigue: 3, nextLoad: 'same', effort: '12' }), /RPE/);
  assert.equal(sb.calls.length, 2);
  assert.match(questionnaireProblem({ energy: '', effort: '12' }), /энергию/, 'energy is still asked first');
});

test('getLastExerciseFact: RPE per set', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:get_last_exercise_fact': { data: {
    on: '2026-12-13', done_at: null, sets: [{ set_number: 1, reps: 8, weight_kg: '37.50', rpe: '8.0' }],
  }, error: null } } });
  assert.deepEqual((await getLastExerciseFact(sb, 'se1'))?.sets, [{ set_number: 1, reps: 8, weight_kg: 37.5, rpe: 8 }]);
});

test('exerciseRunHtml: RPE choice, «Было» under each set, plan → fact for done sets (flags on)', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 8, weight_kg: 37.5, rpe: 8.5 };
  const html = exerciseRunHtml(d, 'se1', { last: /** @type {any} */ (LAST), rest: REST, rpe: true, compare: true, inputs: { st2: { rpe: '9' } } });
  assert.equal((html.match(/data-set-rpe=/g) || []).length, 3, 'an RPE choice per set');
  assert.match(html, /data-set-rpe="st1"[^>]*>[\s\S]*?<option value="8.5" selected>8,5<\/option>/, 'the stored RPE is selected');
  assert.match(html, /data-set-rpe="st2"[^>]*>[\s\S]*?<option value="9" selected>9<\/option>/, 'a chosen, unsaved RPE survives a re-render');
  assert.match(html, /data-set-was="1">Было 8 × 37,5 кг · RPE 8</);
  assert.match(html, /data-set-was="2">Было 7 × 37,5 кг</);
  assert.match(html, /data-set-was="3"><\/span>/, 'no third set last time — the line stays empty');
  assert.match(html, /data-set-row="1"[\s\S]*план 8 × 35 кг → факт 8 × 37,5 кг[\s\S]*↑[\s\S]*RPE 8,5/);
  assert.match(html, /data-set-row="2"[\s\S]*?<span class="set-plan mut">план 8 × 35 кг<\/span>/, 'a set not done yet keeps the plan hint');
  assert.match(html, /RPE — насколько тяжело/);
});

test('exerciseRunHtml: flags off = the v1.15.0 screen', () => {
  const d = normalizeSessionDetail(structuredClone(RAW));
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 8, weight_kg: 37.5 };
  const html = exerciseRunHtml(d, 'se1', { last: /** @type {any} */ (LAST), rest: REST });
  assert.doesNotMatch(html, /data-set-rpe|data-set-was|data-set-compare|RPE — насколько/);
  assert.match(html, /data-set-row="1"[\s\S]*?<span class="set-plan mut">план 8 × 35 кг<\/span>/);
});

test('exerciseRunHtml: a finished workout shows plan → fact with RPE but no inputs', () => {
  const d = normalizeSessionDetail({ ...structuredClone(RAW), status: 'completed' });
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 6, weight_kg: 35, rpe: 10 };
  const html = exerciseRunHtml(d, 'se1', { last: /** @type {any} */ (LAST), rest: REST, rpe: true, compare: true });
  assert.doesNotMatch(html, /data-set-rpe/);
  assert.match(html, /факт 6 × 35 кг <b class="set-trend" aria-label="меньше плана">↓<\/b> · RPE 10/);
});

test('questionnaire: optional workout RPE 1..10 with the flag', () => {
  const on = questionnaireHtml({ effort: '7' }, { rpe: true });
  assert.match(on, /data-finish-scale="effort"/);
  assert.equal((on.match(/name="finish-effort"/g) || []).length, 10);
  assert.match(on, /value="7" checked/);
  assert.match(on, /по желанию/);
  assert.doesNotMatch(questionnaireHtml({}), /finish-effort/);
  const d = normalizeSessionDetail(structuredClone(RAW));
  d.exercises[0].sets[0].is_completed = true;
  assert.match(runSessionHtml(d, { backHref: '#/c', backLabel: 'x', finishing: true, rpe: true }), /finish-effort/);
});

test('the opened workout and the answers: RPE of the workout and of every set', () => {
  const d = normalizeSessionDetail({ ...structuredClone(RAW), status: 'completed', energy_level: 4, fatigue_level: 3, next_load: 'same', perceived_effort: 8 });
  d.exercises[0].sets[0] = { ...d.exercises[0].sets[0], is_completed: true, reps: 8, weight_kg: 37.5, rpe: 9 };
  d.exercises[0].sets[1] = { ...d.exercises[0].sets[1], is_completed: true, reps: 8, weight_kg: 35 };
  assert.equal(d.feedback?.effort, 8);
  assert.match(feedbackHtml(d.feedback), /Тяжесть \(RPE\)<\/dt><dd>8 из 10/);
  const cmp = sessionDetailHtml(d, { backHref: '#/x', backLabel: 'x', compare: true });
  assert.match(cmp, /data-set-compare-list/);
  assert.match(cmp, /<span class="set-num">1<\/span>[\s\S]*?план 8 × 35 кг → факт 8 × 37,5 кг[\s\S]*?↑[\s\S]*?RPE 9/);
  assert.match(cmp, /<span class="set-num">2<\/span>[\s\S]*?факт 8 × 35 кг[\s\S]*?=/);
  assert.match(cmp, /Тяжесть \(RPE\)/);
  const old = sessionDetailHtml(d, { backHref: '#/x', backLabel: 'x' });
  assert.match(old, /Факт: 8 × 37,5 кг \(RPE 9\), 8 × 35 кг/, 'flag off: one line, RPE in brackets');
  const onlyEffort = normalizeSessionDetail({ ...RAW, status: 'completed', perceived_effort: 6 });
  assert.equal(onlyEffort.feedback?.effort, 6, 'a workout rated only by RPE still has feedback');
});
