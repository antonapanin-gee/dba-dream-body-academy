// Раунд 4, этап 2, пункт 4 (DBA-M21 v1.20.0): check-ins — pure helpers and the service calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newQuestion, normalizeQuestions, questionsProblem, frequencyText, answersFromForm, answerText, checkinErrorMessage,
  shortDay, dayIso, checkinBuilderHtml, trainerCheckinsHtml, clientCheckinCardHtml, checkinFormHtml,
  createCheckinSchedule, listCheckins, submitCheckin, listCheckinSchedules,
  missedText, missesTagHtml, checkinStripHtml, checkinReminderText, listCheckinMisses, getReminderSchedule,
} from '../js/supabase/checkins.js';

const Q = [
  { id: 'q1', type: 'scale5', label: 'Сон', required: true },
  { id: 'q2', type: 'measure', measure: 'weight', label: 'Вес', required: false },
  { id: 'q3', type: 'number', label: 'Шаги', unit: 'шагов', required: false },
  { id: 'q4', type: 'text', label: 'Комментарий', required: false },
  { id: 'q5', type: 'photo', angle: 'front', label: 'Фото спереди', required: false },
];

test('newQuestion / normalizeQuestions: ids q1…qN, only the keys of the type', () => {
  assert.deepEqual(newQuestion('measure', 3), { id: 'q3', type: 'measure', label: 'Вес', required: true, measure: 'weight' });
  assert.equal(newQuestion('photo').angle, 'front');
  const n = normalizeQuestions(/** @type {any} */ ([{ id: 'q9', type: 'number', label: '  Вода ', unit: ' л ', required: 1, measure: 'x' }, { id: 'x', type: 'text', label: 'Как вы?', unit: 'кг' }]));
  assert.deepEqual(n, [{ id: 'q1', type: 'number', label: 'Вода', required: true, unit: 'л' }, { id: 'q2', type: 'text', label: 'Как вы?', required: false }]);
});

test('questionsProblem: empty, no label, the same measure twice', () => {
  assert.match(questionsProblem([]), /хотя бы один/);
  assert.match(questionsProblem([{ id: 'q1', type: 'scale5', label: ' ', required: true }]), /текст/);
  assert.match(questionsProblem([newQuestion('measure', 1), newQuestion('measure', 2)]), /дважды/);
  assert.equal(questionsProblem(Q), '');
});

test('frequencyText', () => {
  assert.equal(frequencyText({ frequency: 'daily' }), 'каждый день');
  assert.equal(frequencyText({ frequency: 'weekly', weekdays: [4, 1] }), 'по пн, чт');
  assert.equal(frequencyText({ frequency: 'weekly', weekdays: [7] }), 'раз в неделю: вс');
});

test('answersFromForm: numbers, ranges, required, skipped empties', () => {
  assert.match(answersFromForm(Q, {}).problem, /Сон/);
  assert.match(answersFromForm(Q, { q1: '6' }).problem, /от 1 до 5/);
  assert.match(answersFromForm(Q, { q1: '3', q2: '900' }).problem, /от 20 до 400/);
  assert.match(answersFromForm(Q, { q1: '2.5' }).problem, /целое/);
  assert.match(answersFromForm(Q, { q1: '3', q3: 'много' }).problem, /число/);
  assert.deepEqual(answersFromForm(Q, { q1: '4', q2: '69,44', q3: '8000', q4: ' Спал плохо ', q5: 'ph1' }),
    { answers: { q1: 4, q2: 69.4, q3: 8000, q4: 'Спал плохо', q5: 'ph1' }, problem: '' });
  assert.deepEqual(answersFromForm(Q, { q1: '1', q4: '   ' }).answers, { q1: 1 });
});

test('answerText', () => {
  assert.equal(answerText(Q[0], 4), '4 из 5');
  assert.equal(answerText(Q[1], 69.4), '69,4 кг');
  assert.equal(answerText(Q[2], 8000), '8000 шагов');
  assert.equal(answerText(Q[4], 'ph1'), 'фото приложено');
  assert.equal(answerText(Q[3], undefined), '—');
});

test('checkinErrorMessage reads the code from cause', () => {
  assert.match(checkinErrorMessage(Object.assign(new Error('x'), { cause: { code: '23505' } })), /уже отправлен/);
  assert.match(checkinErrorMessage({ code: '42501' }), /Нет доступа/);
  assert.match(checkinErrorMessage(new Error('this check-in is not due today')), /не ожидается/);
  assert.match(checkinErrorMessage(new Error('at most 5 active check-ins per client')), /5 активных/);
});

test('shortDay / dayIso', () => {
  assert.equal(shortDay('2026-12-21'), '21 дек');
  assert.equal(dayIso(new Date(2026, 11, 31), 1), '2027-01-01');
});

test('checkinBuilderHtml: fields, weekdays only for weekly, escaping', () => {
  const daily = checkinBuilderHtml({ title: '<b>', frequency: 'daily', questions: [newQuestion('scale5', 1), newQuestion('photo', 2)], templates: [{ id: 't1', title: 'Мой' }] });
  assert.match(daily, /data-checkin-title/);
  assert.match(daily, /value="&lt;b&gt;"/);
  assert.match(daily, /data-checkin-template/);
  assert.doesNotMatch(daily, /data-checkin-weekday/);
  assert.match(daily, /data-checkin-q-angle="1"/);
  const weekly = checkinBuilderHtml({ frequency: 'weekly', weekdays: [1, 4], questions: [] });
  assert.equal((weekly.match(/data-checkin-weekday=/g) || []).length, 7);
  assert.equal((weekly.match(/checked/g) || []).length, 3); // weekly radio + 2 days
});

test('trainerCheckinsHtml: active schedules with «Остановить», answers newest first', () => {
  const html = trainerCheckinsHtml(/** @type {any} */ ({
    active: true,
    schedules: [{ id: 's1', title: 'Утро', frequency: 'daily', weekdays: null, questions_snapshot: Q, starts_on: '2026-12-20', is_active: true },
      { id: 's2', title: 'Старый', frequency: 'daily', questions_snapshot: Q, starts_on: '2026-12-01', is_active: false }],
    rows: [{ schedule_id: 's1', title: 'Утро', due_on: '2026-12-20', status: 'done', response_id: 'r1', answers: { q1: 3 }, questions: Q },
      { schedule_id: 's1', title: 'Утро', due_on: '2026-12-21', status: 'done', response_id: 'r2', answers: { q1: 5, q2: 70 }, questions: Q },
      { schedule_id: 's1', title: 'Утро', due_on: '2026-12-19', status: 'missed', response_id: null, answers: null, questions: Q }],
  }));
  assert.match(html, /data-checkin-stop="s1"/);
  assert.doesNotMatch(html, /Старый/);
  assert.ok(html.indexOf('data-checkin-response="r2"') < html.indexOf('data-checkin-response="r1"'));
  assert.match(html, /5 из 5/);
  assert.match(html, /data-checkin-new/);
  assert.doesNotMatch(trainerCheckinsHtml({ active: false, schedules: [], rows: [] }), /data-checkin-new/);
});

test('clientCheckinCardHtml: today due / done, past statuses; nothing → empty', () => {
  const rows = [
    { schedule_id: 's1', title: 'Утро', due_on: '2026-12-21', status: 'due', questions: Q },
    { schedule_id: 's2', title: 'Вечер', due_on: '2026-12-21', status: 'done', questions: Q },
    { schedule_id: 's1', title: 'Утро', due_on: '2026-12-20', status: 'missed', questions: Q },
    { schedule_id: 's1', title: 'Утро', due_on: '2026-12-22', status: 'upcoming', questions: Q },
  ];
  const html = clientCheckinCardHtml(/** @type {any} */ (rows), '2026-12-21');
  assert.match(html, /href="#\/checkin\/s1"/);
  assert.match(html, /data-checkin-today="s2" data-status="done"/);
  assert.match(html, /20 дек · пропущен/);
  assert.doesNotMatch(html, /22 дек/);
  assert.equal(clientCheckinCardHtml([], '2026-12-21'), '');
});

test('checkinFormHtml: a field per question, scale radios, the photo input', () => {
  const html = checkinFormHtml(/** @type {any} */ ({ schedule_id: 's1', due_on: '2026-12-21', questions: Q }), { values: { q1: '3' } });
  assert.equal((html.match(/data-checkin-field=/g) || []).length, 5);
  assert.equal((html.match(/name="q1"/g) || []).length, 5);
  assert.match(html, /value="3" data-checkin-answer="q1" checked/);
  assert.match(html, /data-checkin-photo="q5"/);
  assert.match(html, /кг/);
});

test('service: the RPC arguments; a missing function → null', async () => {
  const calls = [];
  const sb = { rpc: async (fn, args) => { calls.push([fn, args]); return fn === 'list_checkins' ? { data: null, error: { code: 'PGRST202' } } : { data: 'ok', error: null }; },
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { code: 'PGRST205' } }) }) }) }) }) };
  await createCheckinSchedule(sb, { clientId: 'c', title: 'T', questions: Q, frequency: 'daily', weekdays: [1], startsOn: '2026-12-21' });
  assert.deepEqual(calls[0], ['create_checkin_schedule', { p_client_id: 'c', p_title: 'T', p_questions: Q, p_frequency: 'daily', p_weekdays: null,
    p_remind_at: null, p_starts_on: '2026-12-21', p_template_id: null }]);
  assert.equal(await listCheckins(sb, { clientId: 'c', from: 'a', to: 'b' }), null);
  assert.equal(await listCheckinSchedules(sb, 'c'), null);
  await submitCheckin(sb, { scheduleId: 's', dueOn: '2026-12-21', answers: { q1: 3 } });
  assert.deepEqual(calls.at(-1), ['submit_checkin', { p_schedule_id: 's', p_due_on: '2026-12-21', p_answers: { q1: 3 } }]);
});

test('missedText / missesTagHtml: neutral wording, nothing when no misses', () => {
  assert.equal(missedText(3), 'Пропущено чек-инов: 3');
  assert.match(missesTagHtml({ missed: 2 }), /data-checkin-misses="2"[^>]*>Пропущено чек-инов: 2</);
  assert.equal(missesTagHtml({ missed: 0 }), '');
  assert.equal(missesTagHtml(null), '');
});

test('checkinStripHtml: 14 cells, a miss wins over an answer, counts in the note', () => {
  const rows = /** @type {any} */ ([
    { due_on: '2026-12-21', status: 'due' },
    { due_on: '2026-12-20', status: 'done' },
    { due_on: '2026-12-19', status: 'missed' },
    { due_on: '2026-12-18', status: 'done' }, { due_on: '2026-12-18', status: 'missed' },
    { due_on: '2026-12-01', status: 'missed' },
  ]);
  const html = checkinStripHtml(rows, '2026-12-21');
  assert.equal((html.match(/data-strip-day=/g) || []).length, 14);
  assert.match(html, /data-strip-day="2026-12-08"/);
  assert.doesNotMatch(html, /2026-12-07|2026-12-01/);
  assert.match(html, /data-strip-day="2026-12-21" data-strip-status="due"/);
  assert.match(html, /data-strip-day="2026-12-20" data-strip-status="done"/);
  assert.match(html, /data-strip-day="2026-12-18" data-strip-status="missed"/);
  assert.match(html, /data-strip-day="2026-12-10" data-strip-status="none"/);
  assert.match(html, /отправлено 1, пропущено 2/);
  assert.equal(checkinStripHtml(rows, 'bad'), '');
});

test('trainerCheckinsHtml: the strip appears only with today and some check-ins', () => {
  const rows = /** @type {any} */ ([{ schedule_id: 's1', title: 'Утро', due_on: '2026-12-20', status: 'missed', questions: Q }]);
  assert.match(trainerCheckinsHtml({ active: true, schedules: [], rows, today: '2026-12-21' }), /data-strip-status="missed"/);
  assert.doesNotMatch(trainerCheckinsHtml({ active: true, schedules: [], rows }), /data-strip-day/);
  assert.doesNotMatch(trainerCheckinsHtml({ active: true, schedules: [], rows: [], today: '2026-12-21' }), /data-strip-day/);
});

test('checkinReminderText: with and without a title', () => {
  assert.equal(checkinReminderText({ title: 'Утро' }), 'Пора заполнить чек-ин «Утро»');
  assert.equal(checkinReminderText(null), 'Пора заполнить чек-ин');
});

test('listCheckinMisses: map by client; missing RPC → null', async () => {
  /** @type {any[]} */ const calls = [];
  const sb = { rpc: async (/** @type {string} */ n, /** @type {any} */ a) => { calls.push([n, a]); return { data: [{ client_id: 'c1', missed: 3, done: '2', last_missed: '2026-12-20' }], error: null }; } };
  assert.deepEqual(await listCheckinMisses(sb, 14), { c1: { missed: 3, done: 2, last_missed: '2026-12-20' } });
  assert.deepEqual(calls, [['list_checkin_misses', { p_days: 14 }]]);
  const gone = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } }) };
  assert.equal(await listCheckinMisses(gone, 14), null);
});

test('getReminderSchedule: reads the title by id; no id → null', async () => {
  /** @type {any[]} */ const seen = [];
  const q = { select: () => q, eq: (/** @type {string} */ c, /** @type {string} */ v) => { seen.push([c, v]); return q; }, maybeSingle: async () => ({ data: { id: 's1', title: 'Утро' }, error: null }) };
  const sb = { from: (/** @type {string} */ t) => { seen.push(t); return q; } };
  assert.deepEqual(await getReminderSchedule(sb, { checkin_schedule_id: 's1' }), { id: 's1', title: 'Утро' });
  assert.deepEqual(seen, ['checkin_schedules', ['id', 's1']]);
  assert.equal(await getReminderSchedule(sb, {}), null);
});
