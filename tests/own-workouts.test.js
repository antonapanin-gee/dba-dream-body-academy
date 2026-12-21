// DBA-M06/M05/M04/M08 правка 2: the client's own workouts — two tabs, source
// «сам / от тренера», create / «Повторить», the trainer reads them read-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import { canEditSession, createMySession, normalizeSessionDetail, repeatDraft, updateAssignedSession } from '../js/supabase/session-editor.js';
import { clientTab, clientTabsHtml, sourceTagHtml, splitBySource, weekSourceText } from '../js/supabase/own-workouts-view.js';
import { normalizeProgress } from '../js/supabase/trainee-progress.js';
import { sessionDetailHtml } from '../js/supabase/session-view.js';
import { runSessionHtml } from '../js/supabase/session-run-view.js';

const RAW = {
  id: 'o1', title: 'Моя спина', scheduled_on: '2026-12-19', status: 'planned', client_id: 'c1', trainer_id: null, source: 'client',
  session_exercises: [
    { id: 'x1', exercise_id: 'e1', name: 'Тяга', position: 1, notes: 'медленно',
      session_sets: [1, 2, 3].map((n) => ({ id: 's' + n, set_number: n, target_reps: 12, target_weight_kg: '40.00', is_completed: false })) },
    { id: 'x2', exercise_id: null, name: 'Удалённое из каталога', position: 2, notes: null, session_sets: [{ id: 't1', set_number: 1, target_reps: 8 }] },
  ],
};

test('source tags: «сам» / «от тренера»; the trainer sees «создал сам»', () => {
  assert.match(sourceTagHtml('client', 'client'), /data-source="client">сам</);
  assert.match(sourceTagHtml('client', 'trainer'), />создал сам</);
  assert.match(sourceTagHtml('trainer', 'client'), /data-source="trainer">от тренера</);
  assert.match(sourceTagHtml(undefined, 'trainer'), /от тренера/, 'older rows count as the trainer\'s');
});

test('tabs: ?tab= wins, otherwise the trainer tab when there is a trainer', () => {
  assert.equal(clientTab('tab=own', true), 'own');
  assert.equal(clientTab('tab=trainer', false), 'trainer');
  assert.equal(clientTab('', true), 'trainer');
  assert.equal(clientTab('', false), 'own');
  assert.equal(clientTab('tab=evil', true), 'trainer');
  const html = clientTabsHtml('own', { trainer: 2, own: 0 });
  assert.match(html, /role="tablist"/);
  assert.match(html, /href="#\/client\?tab=own" aria-selected="true"/);
  assert.match(html, /href="#\/client\?tab=trainer" aria-selected="false"[^>]*>Тренировки тренера <span class="client-tab-count">2</);
});

test('split by source and the week line (shared progress)', () => {
  const p = normalizeProgress({
    upcoming: [{ id: 'a', source: 'trainer' }, { id: 'b', source: 'client' }, { id: 'c' }],
    recent: [{ id: 'd', source: 'client', status: 'completed' }],
    weeks: [{ week_start: '2026-12-07', completed: 1 }, { week_start: '2026-12-14', completed: 3, completed_self: 1, is_current: true }],
  });
  assert.equal(p.upcoming[2].source, 'trainer');
  assert.equal(p.weeks[0].completed_self, 0);
  const s = splitBySource(p);
  assert.deepEqual(s.trainer.upcoming.map((x) => x.id), ['a', 'c']);
  assert.deepEqual(s.own.upcoming.map((x) => x.id), ['b']);
  assert.deepEqual(s.own.recent.map((x) => x.id), ['d']);
  assert.equal(weekSourceText(p.weeks), 'Выполнено за неделю: 3 (от тренера 2 · сам 1)');
  assert.equal(weekSourceText([]), 'Выполнено за неделю: 0 (от тренера 0 · сам 0)');
});

test('who edits: the trainer — assigned only; the client — own only; both before the start', () => {
  const own = normalizeSessionDetail(RAW);
  assert.equal(own.source, 'client');
  assert.equal(canEditSession(own, 'client'), true);
  assert.equal(canEditSession(own, 'trainer'), false);
  const assigned = normalizeSessionDetail({ ...RAW, source: undefined });
  assert.equal(assigned.source, 'trainer');
  assert.equal(canEditSession(assigned), true);
  assert.equal(canEditSession(assigned, 'client'), false);
  assert.equal(canEditSession({ ...own, status: 'completed' }, 'client'), false);
});

test('createMySession: one RPC, catalogue exercises only, readable errors', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:create_my_session': { data: { session_id: 'n1', title: 'Т', exercises: 1 }, error: null } } });
  const res = await createMySession(sb, { title: '  Ноги   сам ', scheduledOn: '2026-12-20',
    exercises: [{ name: 'Присед', exerciseId: 'e1', sets: '4', reps: '10', weight: '60 кг', note: 'отдых 2 мин' }] });
  assert.equal(res.session_id, 'n1');
  assert.deepEqual(sb.calls[0].args, { p_title: 'Ноги сам', p_scheduled_on: '2026-12-20',
    p_exercises: [{ exercise_id: 'e1', sets: 4, reps: 10, weight_kg: 60, notes: 'отдых 2 мин' }] });
  const sb0 = createFakeSupabase();
  await assert.rejects(createMySession(sb0, { title: ' ', exercises: [{ name: 'A', exerciseId: 'e1' }] }), /название/);
  await assert.rejects(createMySession(sb0, { title: 'T', exercises: [] }), /хотя бы одно/);
  await assert.rejects(createMySession(sb0, { title: 'T', scheduledOn: '20.12', exercises: [{ name: 'A', exerciseId: 'e1' }] }), /Дата/);
  assert.equal(sb0.calls.length, 0);
  const denied = createFakeSupabase({ results: { 'rpc:create_my_session': { data: null, error: { code: '42501', message: 'only a client can create their own workout' } } } });
  await assert.rejects(createMySession(denied, { title: 'T', exercises: [{ name: 'A', exerciseId: 'e1' }] }), /только клиент/);
});

test('the trainer editing an own workout gets a clear refusal', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:update_assigned_session': { data: null, error: { code: '42501', message: 'the client created this workout — only they can edit it' } } } });
  await assert.rejects(updateAssignedSession(sb, { sessionId: 'o1', title: 'T', exercises: [{ name: 'A', exerciseId: 'e1' }] }), /Клиент создал эту тренировку сам/);
});

test('«Повторить»: the same exercises on a new date, rows gone from the catalogue dropped', () => {
  const d = repeatDraft(normalizeSessionDetail(RAW), '2026-12-25');
  assert.equal(d.title, 'Моя спина');
  assert.equal(d.scheduledOn, '2026-12-25');
  assert.deepEqual(d.exercises, [{ name: 'Тяга', sets: '3', reps: '12', weight: '40', note: 'медленно', recommendation: '', videoUrl: '', exerciseId: 'e1' }]);
});

test('workout screens: the source tag; own workout has «Редактировать» and «Повторить»; the trainer sees «создал сам» read-only', () => {
  const own = normalizeSessionDetail(RAW);
  const mine = runSessionHtml(own, { backHref: '#/client?tab=own', backLabel: 'x', own: { canEdit: true, repeatHref: '#/client/workouts/new?repeat=o1' } });
  assert.match(mine, /data-source="client">сам/);
  assert.match(mine, /data-own-edit/);
  assert.match(mine, /href="#\/client\/workouts\/new\?repeat=o1" data-own-repeat/);
  const assigned = runSessionHtml(normalizeSessionDetail({ ...RAW, source: 'trainer' }), { backHref: '#/client', backLabel: 'x' });
  assert.match(assigned, /от тренера/);
  assert.doesNotMatch(assigned, /data-own-edit|data-own-repeat/);
  const trainer = sessionDetailHtml(own, { canEdit: false, lockedNote: 'Клиент создал эту тренировку сам — редактировать её может только он.', backHref: '#/x', backLabel: 'x', viewer: 'trainer' });
  assert.match(trainer, /создал сам/);
  assert.match(trainer, /редактировать её может только он/);
  assert.doesNotMatch(trainer, /data-session-edit/);
});
