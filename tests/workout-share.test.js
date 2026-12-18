// DBA-M09 правка 2(в): «Показать тренеру» — the client's own workout as a card in the trainer chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import { shareCardText, shareState, shareWorkoutWithTrainer } from '../js/supabase/workout-share.js';
import { messageBubbleHtml, workoutShareHref } from '../js/supabase/chat-view.js';
import { runSessionHtml } from '../js/supabase/session-run-view.js';
import { normalizeSessionDetail } from '../js/supabase/session-editor.js';

const own = { id: 's1', title: 'Грудь сама', scheduled_on: '2026-12-22', source: 'client' };

test('shareCardText: «Моя тренировка: «…» · date»; no title / no date handled', () => {
  assert.match(shareCardText(own), /^Моя тренировка: «Грудь сама» · .*22 декабря/);
  assert.equal(shareCardText({ title: '  ', scheduled_on: null }), 'Моя тренировка: «Без названия»');
});

test('shareState: only own workouts; disabled with a hint without a trainer', () => {
  assert.deepEqual(shareState(own, { id: 't1' }), { can: true, hint: '' });
  assert.deepEqual(shareState({ ...own, source: 'trainer' }, { id: 't1' }), { can: false, hint: '' });
  const none = shareState(own, null);
  assert.equal(none.can, false);
  assert.match(none.hint, /когда у вас есть тренер/);
});

test('shareWorkoutWithTrainer: opens the direct thread and posts the card with workout_session_id', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:start_direct_conversation': { data: 'conv1', error: null }, 'from:messages': { data: { id: 'm1' }, error: null } } });
  const res = await shareWorkoutWithTrainer(sb, { trainerId: 't1', detail: own });
  assert.deepEqual(res, { conversationId: 'conv1', messageId: 'm1' });
  assert.deepEqual(sb.calls[0], { type: 'rpc', fn: 'start_direct_conversation', args: { p_other_user_id: 't1' } });
  const insert = sb.calls[1].chain.find((c) => c[0] === 'insert')[1];
  assert.equal(insert.conversation_id, 'conv1');
  assert.equal(insert.kind, 'text');
  assert.equal(insert.workout_session_id, 's1');
  assert.match(insert.body, /^Моя тренировка: «Грудь сама»/);
});

test('shareWorkoutWithTrainer: refusals before the network and readable database refusals', async () => {
  const sb = createFakeSupabase();
  await assert.rejects(shareWorkoutWithTrainer(sb, { trainerId: '', detail: own }), /когда у вас есть тренер/);
  await assert.rejects(shareWorkoutWithTrainer(sb, { trainerId: 't1', detail: { ...own, source: 'trainer' } }), /только свою тренировку/);
  assert.equal(sb.calls.length, 0);
  const denied = createFakeSupabase({ results: { 'rpc:start_direct_conversation': { data: 'c', error: null },
    'from:messages': { data: null, error: { code: '42501', message: 'only the client can share their own workout' } } } });
  await assert.rejects(shareWorkoutWithTrainer(denied, { trainerId: 't1', detail: own }), /только свою тренировку и только своему тренеру/);
});

test('chat: a shared workout is a card; the client opens their copy, the trainer the read-only one in the card', () => {
  const m = { id: 'm1', sender_id: 'c1', kind: 'text', body: 'Моя тренировка: «Грудь сама»', workout_session_id: 's1', created_at: '2026-12-18T10:00:00Z' };
  assert.equal(workoutShareHref(m, true), '#/client/sessions/s1');
  assert.equal(workoutShareHref(m, false), '#/trainees/c1/sessions/s1');
  const trainerSide = messageBubbleHtml(m, { mine: false });
  assert.match(trainerSide, /class="chat-workout-card" data-shared-workout="s1" href="#\/trainees\/c1\/sessions\/s1"/);
  assert.match(trainerSide, /Клиент показал тренировку/);
  assert.match(trainerSide, /Открыть тренировку →/);
  assert.match(messageBubbleHtml(m, { mine: true }), /Вы показали тренеру/);
  // an ordinary message stays plain text; the body is escaped in the card
  assert.doesNotMatch(messageBubbleHtml({ ...m, workout_session_id: null }, { mine: false }), /chat-workout-card/);
  assert.match(messageBubbleHtml({ ...m, body: '<b>x</b>' }, { mine: false }), /&lt;b&gt;x&lt;\/b&gt;/);
});

test('own workout screen: «Показать тренеру» enabled, or disabled with the hint', () => {
  const detail = normalizeSessionDetail({ ...own, status: 'planned', client_id: 'c1', session_exercises: [] });
  const base = { backHref: '#/client?tab=own', backLabel: '← Мои тренировки' };
  const on = runSessionHtml(detail, { ...base, own: { canEdit: true, repeatHref: '#r', share: { can: true, hint: '' } } });
  assert.match(on, /<button type="button" data-own-share onclick="shareWithTrainer\(\)">Показать тренеру<\/button>/);
  const off = runSessionHtml(detail, { ...base, own: { canEdit: true, repeatHref: '#r', share: { can: false, hint: 'Показать тренировку можно, когда у вас есть тренер.' } } });
  assert.match(off, /data-own-share onclick="shareWithTrainer\(\)" disabled aria-describedby="own-share-hint"/);
  assert.match(off, /id="own-share-hint" data-own-share-hint>Показать тренировку можно, когда у вас есть тренер\./);
  const busy = runSessionHtml(detail, { ...base, own: { canEdit: true, repeatHref: '#r', share: { can: true, hint: '', busy: true } } });
  assert.match(busy, /disabled>Отправляем…/);
  assert.doesNotMatch(runSessionHtml(detail, { ...base, own: { canEdit: true, repeatHref: '#r' } }), /data-own-share/);
});
