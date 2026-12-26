// Раунд 4, этап 2, пункт 2 (DBA-M20): «Ждут разбора» — service calls and pure views.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listReviewQueue, reviewQueueCount, markReviewed, normalizeReviewItem, waitingText, reviewSummaryLines,
  reviewItemHtml, reviewQueueHtml, sessionReviewHtml,
} from '../js/supabase/review-queue.js';
import { normalizeSessionDetail } from '../js/supabase/session-editor.js';

const row = (over = {}) => ({
  kind: 'workout', id: 's1', client_id: 'c1', client_name: 'Анна <b>', client_avatar_url: null,
  submitted_at: '2026-12-21T10:00:00Z', title: 'Ноги', scheduled_on: '2026-12-21', total_count: 2,
  summary: { sets_done: 5, sets_planned: 6, effort: 8, energy: 4, fatigue: 3, next_load: 'harder', comment: 'Колено ок',
    progress: [{ name: 'Присед', was: 60, now: 62.5 }] },
  ...over,
});
const fakeSb = (result, calls = []) => ({ rpc: async (name, args) => { calls.push([name, args]); return result; } });

test('listReviewQueue calls the RPC with the kind and limit and normalises rows', async () => {
  const calls = [];
  const items = /** @type {any[]} */ (await listReviewQueue(fakeSb({ data: [row()], error: null }, calls), { kind: 'workout', limit: 10 }));
  assert.deepEqual(calls, [['list_review_queue', { p_kind: 'workout', p_limit: 10 }]]);
  assert.equal(items.length, 1);
  assert.equal(items[0].summary.sets_done, 5);
  assert.equal(items[0].total_count, 2);
  const all = [];
  await listReviewQueue(fakeSb({ data: [], error: null }, all));
  assert.deepEqual(all[0][1], { p_kind: null, p_limit: 50 }, 'no kind = all');
});

test('listReviewQueue returns null before the migration; other errors throw', async () => {
  assert.equal(await listReviewQueue(fakeSb({ data: null, error: { code: 'PGRST202', message: 'x' } })), null);
  assert.equal(await listReviewQueue(fakeSb({ data: null, error: { code: '42883', message: 'x' } })), null);
  await assert.rejects(listReviewQueue(fakeSb({ data: null, error: { code: '42501', message: 'нет доступа' } })));
});

test('reviewQueueCount reads total_count; markReviewed sends kind and id', async () => {
  assert.equal(await reviewQueueCount(fakeSb({ data: [row({ total_count: 7 })], error: null })), 7);
  assert.equal(await reviewQueueCount(fakeSb({ data: [], error: null })), 0);
  assert.equal(await reviewQueueCount(fakeSb({ data: null, error: { code: 'PGRST202' } })), 0);
  const calls = [];
  assert.equal(await markReviewed(fakeSb({ data: '2026-12-21T11:00:00+00:00', error: null }, calls), 's1'), '2026-12-21T11:00:00+00:00');
  assert.deepEqual(calls, [['mark_reviewed', { p_kind: 'workout', p_id: 's1' }]]);
  await assert.rejects(markReviewed(fakeSb({ data: null, error: null }), ''), /Не указана/);
});

test('normalizeReviewItem fills defaults for a sparse row', () => {
  const n = normalizeReviewItem({ id: 'x', client_id: 'c', submitted_at: '2026-12-21T10:00:00Z', summary: null });
  assert.equal(n.kind, 'workout');
  assert.deepEqual(n.summary.progress, []);
  assert.equal(n.summary.effort, null);
  assert.equal(n.total_count, 0);
});

test('waitingText: minutes, hours, days', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  assert.equal(waitingText('2026-12-21T11:40:00Z', now), 'ждёт 20 мин');
  assert.equal(waitingText('2026-12-21T07:00:00Z', now), 'ждёт 5 ч');
  assert.equal(waitingText('2026-12-18T11:00:00Z', now), 'ждёт 3 дн.');
  assert.equal(waitingText('bad', now), '');
});

test('reviewSummaryLines: facts, «было → стало», the comment', () => {
  const lines = reviewSummaryLines(normalizeReviewItem(row()).summary);
  assert.equal(lines[0], 'Подходов 5 из 6 · RPE 8 · энергия 4/5 · усталость 3/5 · в следующий раз тяжелее');
  assert.equal(lines[1], 'Присед: было 60 → стало 62,5 кг');
  assert.equal(lines[2], '«Колено ок»');
  assert.deepEqual(reviewSummaryLines({ sets_done: 2, sets_planned: 3, progress: [] }), ['Подходов 2 из 3']);
});

test('reviewItemHtml: escaped name, open link, «Разобрано» button and busy state', () => {
  const h = reviewItemHtml(normalizeReviewItem(row()), { now: new Date('2026-12-21T12:00:00Z') });
  assert.match(h, /data-review-item="s1"/);
  assert.match(h, /Анна &lt;b&gt;/);
  assert.match(h, /href="#\/trainees\/c1\/sessions\/s1"/);
  assert.match(h, /onclick="markReviewItem\('s1','workout'\)"[^>]*>Разобрано</);
  assert.match(h, /ждёт 2 ч/);
  assert.match(reviewItemHtml(normalizeReviewItem(row()), { busy: true }), /disabled>Отмечаю…/);
});

test('reviewQueueHtml: states, filters by kind and client, empty queue', () => {
  assert.match(reviewQueueHtml({ status: 'loading', items: [] }), /Загрузка очереди/);
  assert.match(reviewQueueHtml({ status: 'error', items: [], error: 'сеть' }), /сеть/);
  assert.match(reviewQueueHtml({ status: 'unavailable', items: [] }), /недоступна/);
  assert.match(reviewQueueHtml({ status: 'ready', items: [] }), /data-review-empty/);
  const items = [normalizeReviewItem(row()), normalizeReviewItem(row({ id: 's2', client_id: 'c2', client_name: 'Борис' }))];
  const all = reviewQueueHtml({ status: 'ready', items });
  assert.equal((all.match(/data-review-item=/g) || []).length, 2);
  assert.match(all, /Ждут разбора: <b>2<\/b>/);
  assert.match(all, /<option value="c2">Борис<\/option>/);
  const one = reviewQueueHtml({ status: 'ready', items, clientId: 'c2' });
  assert.equal((one.match(/data-review-item=/g) || []).length, 1);
  assert.match(one, /data-review-item="s2"/);
  assert.match(reviewQueueHtml({ status: 'ready', items, kind: 'checkin' }), /По этому фильтру ничего нет/);
});

test('sessionReviewHtml: only finished assigned workouts; reviewed note; no button without an active link', () => {
  assert.equal(sessionReviewHtml({ status: 'planned', source: 'trainer' }), '');
  assert.equal(sessionReviewHtml({ status: 'completed', source: 'client' }), '');
  assert.match(sessionReviewHtml({ status: 'completed', source: 'trainer', reviewed_at: null }), /data-session-review-done/);
  assert.equal(sessionReviewHtml({ status: 'completed', source: 'trainer', reviewed_at: null }, { canMark: false }), '');
  assert.match(sessionReviewHtml({ status: 'completed', source: 'trainer', reviewed_at: '2026-12-21T11:00:00Z' }), /✓ Разобрано 21 декабря/);
});

test('normalizeSessionDetail keeps reviewed_at (null when absent)', () => {
  assert.equal(normalizeSessionDetail({ id: 'a', reviewed_at: '2026-12-21T11:00:00Z' }).reviewed_at, '2026-12-21T11:00:00Z');
  assert.equal(normalizeSessionDetail({ id: 'a' }).reviewed_at, null);
});

test('a check-in in the queue: answers, the client card link, kind in «Разобрано»', () => {
  const item = normalizeReviewItem({ kind: 'checkin', id: 'r1', client_id: 'c1', client_name: 'Анна', submitted_at: '2026-12-21T09:00:00Z', title: 'Утро',
    scheduled_on: '2026-12-21', total_count: 1, summary: { questions: [{ id: 'q1', type: 'scale5', label: 'Сон', required: true },
      { id: 'q2', type: 'measure', measure: 'weight', label: 'Вес', required: false }, { id: 'q3', type: 'text', label: 'Комментарий', required: false }],
    answers: { q1: 4, q2: 70.5 } } });
  const h = reviewItemHtml(item, { now: new Date('2026-12-21T10:00:00Z') });
  assert.match(h, /data-review-kind="checkin"/);
  assert.match(h, /Чек-ин «Утро» за 21 дек/);
  assert.match(h, /Сон: 4 из 5/);
  assert.match(h, /Вес: 70,5 кг/);
  assert.doesNotMatch(h, /Комментарий/);
  assert.match(h, /href="#\/trainees\/c1"/);
  assert.match(h, /markReviewItem\('r1','checkin'\)/);
});
test('M20: reply is separate from marking and gated',()=>{
 const item=normalizeReviewItem(row());
 assert.doesNotMatch(reviewItemHtml(item),/data-reply/);
 assert.match(reviewItemHtml(item,{replies:true}),/data-reply="s1".*Ответить/);
});

test('M20 · неполная очередь не скрывает оставшиеся события', () => {
  const html = reviewQueueHtml({status:'ready',items:[row({total_count:201})],kind:'checkin'});
  assert.match(html, /<b>201<\/b>/);
  assert.match(html, /среди первых 1 /);
  assert.doesNotMatch(html, /По этому фильтру ничего нет|Всё разобрано/);
});

for (const count of [0,49,50,51,200,201,405]) {
  test('M20 · полная очередь из '+count+' событий с одинаковым временем', async () => {
    const rows=Array.from({length:count},(_,i)=>row({id:String(i),total_count:count,kind:i===200?'checkin':'workout'}));
    const items=await listReviewQueue({rpc:async(name,args)=>{
      assert.equal(name,'list_review_queue_page');
      const start=args.p_after_id===null?0:Number(args.p_after_id)+1;
      if(start) {
        assert.equal(args.p_after_time,rows[start-1].submitted_at);
        assert.equal(args.p_after_kind,rows[start-1].kind);
      }
      return {data:rows.slice(start,start+args.p_limit)};
    }},{paging:true,limit:200});
    assert.ok(items);
    assert.deepEqual(items.map(item=>item.id),rows.map(item=>item.id));
    if(count>200)assert.match(reviewQueueHtml({status:'ready',items,kind:'checkin'}),/data-review-item="200"/);
  });
}
test('M20 · с другого устройства закрыли дело, очередь перечитывается',async()=>{
  let calls=0;
  const items=await listReviewQueue({rpc:async()=>({data:[[row()],[],[row({id:'new',total_count:1})]][calls++]})},{paging:true});
  assert.ok(items);
  assert.deepEqual(items.map(i=>i.id),['new']);
});
test('M20 · при недоступной миграции используется старая очередь, ошибки сети не маскируются',async()=>{
  const items=await listReviewQueue({rpc:async name=>name==='list_review_queue_page'?{error:{code:'PGRST202'}}:{data:[row()] }},{paging:true});
  assert.ok(items);
  assert.equal(items[0].id,'s1');
  await assert.rejects(listReviewQueue(fakeSb({error:{message:'Сеть'}}),{paging:true}));
  await assert.rejects(listReviewQueue(fakeSb({data:[row()]}),{paging:true}),/изменилась/);
});

test('M20 · при полной первой странице дополнительный RPC не нужен',async()=>{
  const calls=[];
  const client=fakeSb({data:[row({total_count:1})]},calls);
  const result=await listReviewQueue(client,{limit:200,paging:'auto'});
  assert.equal(result?.length,1);
  assert.deepEqual(calls,[['list_review_queue',{p_kind:null,p_limit:200}]]);
});
test('M20 · неполная выдача переключается на устойчивую сортировку с первой страницы',async()=>{
  const rows=[row(),row({id:'s2'})];
  const client={rpc:async(name,args)=>({data:name==='list_review_queue'?[rows[1]]:[rows[args.p_after_id?1:0]]})};
  const result=await listReviewQueue(client,{limit:1,paging:'auto'});
  assert.deepEqual(result?.map(r=>r.id),['s1','s2']);
});
