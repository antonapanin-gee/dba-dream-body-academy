// Раунд 4, этап 1 (пункт 5): «Мои подопечные» by the last activity, the inactive mark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  INACTIVE_DAYS, activityLineHtml, activityState, inactiveSummaryHtml, listMyClientsActivity, sortByActivity,
} from '../js/supabase/trainee-activity.js';

const NOW = new Date('2026-12-21T12:00:00');
const ago = (days, hours = 0) => new Date(NOW.getTime() - days * 864e5 - hours * 36e5).toISOString();

test('the threshold is 7 days', () => assert.equal(INACTIVE_DAYS, 7));

test('listMyClientsActivity: one RPC → map; null before the migration', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:list_my_clients_activity': { data: [
    { client_id: 'a', last_activity_at: '2026-12-20T10:00:00Z' }, { client_id: 'b', last_activity_at: null }], error: null } } });
  assert.deepEqual(await listMyClientsActivity(sb), { a: '2026-12-20T10:00:00Z', b: null });
  assert.equal(sb.calls[0].fn, 'list_my_clients_activity');
  const missing = createFakeSupabase({ results: { 'rpc:list_my_clients_activity': { data: null, error: { code: 'PGRST202', message: 'not found' } } } });
  assert.equal(await listMyClientsActivity(missing), null);
  const denied = createFakeSupabase({ results: { 'rpc:list_my_clients_activity': { data: null, error: { code: '42501', message: 'denied' } } } });
  await assert.rejects(listMyClientsActivity(denied), /denied/);
});

test('activityState: today, yesterday, N days, a date; inactive after more than 7 days', () => {
  assert.deepEqual(activityState(ago(0, 2), ago(30), NOW), { lastAt: ago(0, 2), days: 0, inactive: false, label: 'Активность: сегодня', tag: '' });
  assert.equal(activityState(ago(1), ago(30), NOW).label, 'Активность: вчера');
  assert.equal(activityState(ago(3), ago(30), NOW).label, 'Активность: 3 дн. назад');
  const seven = activityState(ago(7), ago(30), NOW);
  assert.equal(seven.inactive, false, 'exactly 7 days is not yet inactive');
  const eight = activityState(ago(8, 1), ago(30), NOW);
  assert.equal(eight.inactive, true);
  assert.equal(eight.tag, 'Неактивен 8 дн.');
  assert.match(eight.label, /^Активность: 13 дек/);
  assert.match(activityState('2025-11-02T10:00:00Z', ago(400), NOW).label, /2025/, 'another year shows the year');
});

test('activityState: no activity — marked only when the link is older than 7 days', () => {
  assert.deepEqual(activityState(null, ago(2), NOW), { lastAt: null, days: null, inactive: false, label: 'Тренировок ещё не было', tag: '' });
  const old = activityState(null, ago(10), NOW);
  assert.equal(old.inactive, true);
  assert.equal(old.tag, 'Нет активности');
  assert.equal(activityState(undefined, null, NOW).inactive, false);
  assert.equal(activityState('not a date', ago(1), NOW).lastAt, null);
});

test('sortByActivity: most recent first, no activity last (newest link first), input untouched', () => {
  const links = [
    { id: 'l1', started_at: ago(50), client: { id: 'old' } },
    { id: 'l2', started_at: ago(5), client: { id: 'none-new' } },
    { id: 'l3', started_at: ago(40), client: { id: 'fresh' } },
    { id: 'l4', started_at: ago(60), client: { id: 'none-old' } },
    { id: 'l5', started_at: ago(30), client: { id: 'mid' } },
  ];
  const activity = { old: ago(12), fresh: ago(0, 3), mid: ago(2), 'none-new': null };
  const sorted = sortByActivity(links, activity);
  assert.deepEqual(sorted.map((l) => l.client.id), ['fresh', 'mid', 'old', 'none-new', 'none-old']);
  assert.deepEqual(links.map((l) => l.id), ['l1', 'l2', 'l3', 'l4', 'l5'], 'not mutated');
  assert.deepEqual(sortByActivity([], {}), []);
});

test('activityLineHtml / inactiveSummaryHtml: escaped line, red tag, summary only when someone is inactive', () => {
  const st = activityState(ago(9), ago(30), NOW);
  const html = activityLineHtml(st);
  assert.match(html, /data-activity data-inactive="true">Активность: 12 дек/);
  assert.match(html, /<span class="tag tag-inactive" data-inactive-tag>Неактивен 9 дн\.<\/span>/);
  assert.doesNotMatch(activityLineHtml(activityState(ago(1), ago(30), NOW)), /data-inactive/);
  assert.match(inactiveSummaryHtml([st, activityState(null, ago(20), NOW), activityState(ago(1), ago(30), NOW)]), /Неактивны больше 7 дней: <b>2<\/b>/);
  assert.equal(inactiveSummaryHtml([activityState(ago(1), ago(30), NOW)]), '');
});
