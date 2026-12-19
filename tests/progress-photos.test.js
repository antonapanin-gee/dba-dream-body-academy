// Раунд 2, правка 7 (DBA-M08): «Мои фотографии» — checks, feed, captions, reminder,
// trainer tile, «до / после», upload / delete / chat services and the HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHOTO_MAX_BYTES, angleLabel, photoDateText, photoFileProblem, photoMetaProblem, fitWithin, groupByDate, sortPhotos,
  weightOn, measuresOn, captionFor, reminderState, tileSummary, defaultCompare, photoChatText, photoErrorMessage,
  uploadProgressPhoto, deleteProgressPhoto, discussPhotoInChat, listProgressPhotos, signPhotoUrls, markPhotosSeen,
  getPhotoNotification, photoNotificationText, updateProgressPhoto,
} from '../js/supabase/progress-photos.js';
import { feedHtml, compareHtml, viewerHtml, photoTileHtml, reminderHtml, uploadFormHtml, visibilityToggleHtml } from '../js/supabase/progress-photos-view.js';
import { messageBubbleHtml } from '../js/supabase/chat-view.js';

const ME = '11111111-1111-1111-1111-111111111111';
const NOW = new Date(2026, 11, 19, 12, 0, 0);
const ph = (id, taken_on, angle = 'front', created_at = `${taken_on}T10:00:00Z`) =>
  ({ id, client_id: ME, taken_on, angle, storage_path: `${ME}/${id}.webp`, created_at });

test('photoFileProblem / photoMetaProblem: jpg / png / webp up to 20 MB; a date not in the future; a known angle', () => {
  assert.equal(photoFileProblem({ type: 'image/jpeg', size: 5e6 }), '');
  assert.match(photoFileProblem({ type: 'image/gif', size: 10 }), /JPG, PNG или WebP/);
  assert.match(photoFileProblem({ type: 'image/png', size: PHOTO_MAX_BYTES + 1 }), /больше 20 МБ/);
  assert.match(photoFileProblem({ type: 'image/png', size: 0 }), /пустой/);
  assert.equal(photoMetaProblem({ takenOn: '2026-12-19', angle: 'side' }, NOW), '');
  assert.match(photoMetaProblem({ takenOn: '2026-12-20', angle: 'side' }, NOW), /будущем/);
  assert.match(photoMetaProblem({ takenOn: '', angle: 'side' }, NOW), /дату/);
  assert.match(photoMetaProblem({ takenOn: '2026-12-19', angle: 'top' }, NOW), /ракурс/);
});

test('labels and dates', () => {
  assert.deepEqual(['front', 'side', 'back', 'x'].map(angleLabel), ['Спереди', 'Сбоку', 'Сзади', 'Без ракурса']);
  assert.equal(photoDateText('2026-12-19', NOW), '19 дек');
  assert.equal(photoDateText('2025-05-02', NOW), '2 мая 2025');
  assert.equal(photoChatText({ taken_on: '2026-12-19', angle: 'side' }, NOW), 'Фото прогресса: 19 дек · сбоку');
});

test('fitWithin: the long side at most 1600, never enlarged, proportions kept', () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
});

test('groupByDate / sortPhotos: newest date first; front, side, back inside a day', () => {
  const list = [ph('a', '2026-11-01', 'back'), ph('b', '2026-12-19', 'side'), ph('c', '2026-12-19', 'front'), ph('d', '2026-11-01', 'front')];
  const g = groupByDate(list);
  assert.deepEqual(g.map((x) => x.on), ['2026-12-19', '2026-11-01']);
  assert.deepEqual(g[0].photos.map((p) => p.id), ['c', 'b']);
  assert.deepEqual(g[1].photos.map((p) => p.id), ['d', 'a']);
  assert.deepEqual(sortPhotos(list).map((p) => p.taken_on), ['2026-12-19', '2026-12-19', '2026-11-01', '2026-11-01']);
});

test('captions: weight on or before the day (a week after as a fallback), girths taken by then', () => {
  const weights = [{ on: '2026-11-01', kg: 80 }, { on: '2026-12-10', kg: 76.5 }];
  assert.equal(weightOn(weights, '2026-12-19')?.kg, 76.5);
  assert.equal(weightOn(weights, '2026-10-28')?.kg, 80, 'within 7 days after');
  assert.equal(weightOn(weights, '2026-09-01'), null);
  const measures = { on: '2026-12-01', waist: 70, hips: 98, chest: 95.5, arm: 30 };
  assert.equal(measuresOn(measures, '2026-11-20'), null, 'not before they were taken');
  assert.equal(captionFor('2026-12-10', { weights, measures }, NOW), 'Вес 76,5 кг · талия 70 · бёдра 98 · грудь 95,5 см (замеры 1 дек)');
  assert.equal(captionFor('2026-12-19', { weights }, NOW), 'Вес 76,5 кг (10 дек)');
  assert.equal(captionFor('2026-01-01', {}, NOW), '');
});

test('reminderState: none yet → «начните»; 14+ days → «пора»; hidden after «Позже» for 14 days', () => {
  assert.ok(reminderState([], { now: NOW }).show);
  assert.match(reminderState([], { now: NOW }).text, /Начните фотодневник/);
  assert.equal(reminderState([ph('a', '2026-12-10')], { now: NOW }).show, false);
  const due = reminderState([ph('a', '2026-12-05'), ph('b', '2026-11-01')], { now: NOW });
  assert.ok(due.show && due.days === 14 && /5 дек/.test(due.text), JSON.stringify(due));
  assert.equal(reminderState([], { now: NOW, dismissedAt: new Date(2026, 11, 10).toISOString() }).show, false);
  assert.ok(reminderState([], { now: NOW, dismissedAt: new Date(2026, 11, 1).toISOString() }).show);
});

test('tileSummary: hidden / empty / last date, count and «новое» after the trainer\'s mark', () => {
  assert.equal(tileSummary({ visible: false, photos: [ph('a', '2026-12-01')] }).state, 'hidden');
  assert.equal(tileSummary({ photos: [] }).state, 'empty');
  const list = [ph('a', '2026-12-01', 'front', '2026-12-01T10:00:00Z'), ph('b', '2026-12-18', 'side', '2026-12-18T10:00:00Z')];
  const never = tileSummary({ photos: list, seenAt: null }, NOW);
  assert.deepEqual([never.state, never.count, never.lastText, never.isNew, never.newCount], ['ready', 2, '18 дек', true, 2]);
  const seen = tileSummary({ photos: list, seenAt: '2026-12-10T00:00:00Z' }, NOW);
  assert.deepEqual([seen.isNew, seen.newCount], [true, 1]);
  assert.equal(tileSummary({ photos: list, seenAt: '2026-12-19T00:00:00Z' }, NOW).isNew, false);
});

test('defaultCompare: the oldest and newest photo of the newest photo\'s angle', () => {
  assert.equal(defaultCompare([ph('a', '2026-12-01')]), null);
  const list = [ph('f1', '2026-10-01', 'front'), ph('s1', '2026-10-01', 'side'), ph('f2', '2026-11-01', 'front'), ph('s2', '2026-12-18', 'side')];
  assert.deepEqual(defaultCompare(list), { before: 's1', after: 's2', angle: 'side' });
  assert.deepEqual(defaultCompare([ph('a', '2026-12-01', 'front'), ph('b', '2026-12-18', 'back')]), { before: 'a', after: 'b', angle: 'back' });
});

test('photoErrorMessage: Russian texts', () => {
  assert.match(photoErrorMessage({ message: 'The object exceeded the maximum allowed size' }), /слишком большое/);
  assert.match(photoErrorMessage({ message: 'new row violates row-level security policy' }), /Нет доступа/);
  assert.match(photoErrorMessage({ message: 'mime type image/gif is not supported' }), /JPG, PNG или WebP/);
  assert.match(photoErrorMessage(new Error('Failed to fetch')), /Нет связи/);
});

/**
 * A chainable fake of the supabase client that records calls.
 * @param {{ uploadError?: any, insertError?: any, rows?: any[], profile?: any, signed?: any }} [o]
 */
function fakeSb({ uploadError = null, insertError = null, rows = [], profile = { photos_visible_to_trainer: true }, signed = null } = {}) {
  const calls = [];
  const bucket = {
    upload: async (path, blob, opts) => { calls.push(['upload', path, blob.type, opts]); return { data: { path }, error: uploadError }; },
    remove: async (paths) => { calls.push(['remove', paths]); return { data: [], error: null }; },
    createSignedUrls: async (paths, ttl) => { calls.push(['sign', paths, ttl]); return { data: signed ?? paths.map((p) => ({ path: p, signedUrl: `https://s/${p}?t=1`, error: null })), error: null }; },
  };
  const query = (table) => {
    const q = {
      _op: 'select',
      select() { return q; }, eq(c, v) { calls.push(['eq', table, c, v]); return q; }, order() { return q; }, limit() { return q; },
      insert(row) { q._op = 'insert'; calls.push(['insert', table, row]); return q; },
      update(row) { q._op = 'update'; calls.push(['update', table, row]); return q; },
      upsert(row, o) { q._op = 'upsert'; calls.push(['upsert', table, row, o]); return q; },
      delete() { q._op = 'delete'; calls.push(['delete', table]); return q; },
      single: async () => {
        if (q._op === 'insert' && table === 'messages') return { data: { id: 'm1' }, error: null };
        if (q._op === 'insert') return insertError ? { data: null, error: insertError } : { data: { id: 'p1', ...calls.find((c) => c[0] === 'insert')[2] }, error: null };
        if (q._op === 'upsert') return { data: { seen_at: 'now' }, error: null };
        return { data: { id: 'p1', photos_visible_to_trainer: false }, error: null };
      },
      maybeSingle: async () => {
        if (table === 'profiles') return { data: { ...profile, full_name: 'Анна' }, error: null };
        if (table === 'progress_photos') return { data: rows[0] || null, error: null };
        return { data: null, error: null };
      },
      then: (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej),
    };
    return q;
  };
  return {
    calls,
    auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
    storage: { from: (b) => { calls.push(['bucket', b]); return bucket; } },
    from: (t) => { calls.push(['from', t]); return query(t); },
    rpc: async (fn, args) => { calls.push(['rpc', fn, args]); return { data: 'conv1', error: null }; },
  };
}
const blob = (type = 'image/webp', size = 400000) => ({ type, size });

test('uploadProgressPhoto: private bucket <me>/<random>.webp, then the row with date and angle', async () => {
  const sb = fakeSb();
  const row = await uploadProgressPhoto(sb, /** @type {any} */ (blob()), { takenOn: '2026-12-19', angle: 'side', width: 1200, height: 1600 });
  assert.ok(sb.calls.some((c) => c[0] === 'bucket' && c[1] === 'progress-photos'));
  const up = sb.calls.find((c) => c[0] === 'upload');
  assert.match(up[1], new RegExp(`^${ME}/[0-9a-f-]{36}\\.webp$`));
  assert.equal(up[3].upsert, false);
  const ins = sb.calls.find((c) => c[0] === 'insert')[2];
  assert.deepEqual(ins, { taken_on: '2026-12-19', angle: 'side', storage_path: up[1], width: 1200, height: 1600 });
  assert.equal(row.storage_path, up[1]);
});

test('uploadProgressPhoto: the object is removed when the row fails; wrong input is refused before any call', async () => {
  const sb = fakeSb({ insertError: { message: 'new row violates row-level security policy' } });
  await assert.rejects(uploadProgressPhoto(sb, /** @type {any} */ (blob()), { takenOn: '2026-12-19', angle: 'front' }), /Нет доступа/);
  assert.deepEqual(sb.calls.find((c) => c[0] === 'remove')[1], [sb.calls.find((c) => c[0] === 'upload')[1]]);
  const sb2 = fakeSb();
  await assert.rejects(uploadProgressPhoto(sb2, /** @type {any} */ (blob()), { takenOn: '2999-01-01', angle: 'front' }), /будущем/);
  await assert.rejects(uploadProgressPhoto(sb2, /** @type {any} */ (blob('image/gif')), { takenOn: '2026-12-01', angle: 'front' }), /JPG/);
  await assert.rejects(uploadProgressPhoto(sb2, /** @type {any} */ (blob('image/webp', 4e6)), { takenOn: '2026-12-01', angle: 'front' }), /слишком большое/);
  assert.ok(!sb2.calls.some((c) => c[0] === 'upload'));
});

test('delete, update, switch, seen mark, signed links', async () => {
  const sb = fakeSb();
  await deleteProgressPhoto(sb, { id: 'p1', storage_path: `${ME}/p1.webp` });
  assert.ok(sb.calls.some((c) => c[0] === 'delete' && c[1] === 'progress_photos'));
  assert.deepEqual(sb.calls.find((c) => c[0] === 'remove')[1], [`${ME}/p1.webp`]);
  await updateProgressPhoto(sb, 'p1', { takenOn: '2026-12-01', angle: 'back' });
  assert.deepEqual(sb.calls.find((c) => c[0] === 'update' && c[1] === 'progress_photos')[2], { taken_on: '2026-12-01', angle: 'back' });
  await markPhotosSeen(sb, 'c1');
  const up = sb.calls.find((c) => c[0] === 'upsert');
  assert.equal(up[1], 'progress_photo_seen');
  assert.equal(up[2].client_id, 'c1');
  assert.equal(up[3].onConflict, 'trainer_id,client_id');
  const urls = await signPhotoUrls(sb, ['a/1.webp', 'a/1.webp', 'a/2.webp']);
  assert.deepEqual(Object.keys(urls), ['a/1.webp', 'a/2.webp']);
  assert.equal(sb.calls.find((c) => c[0] === 'sign')[2], 3600);
});

test('listProgressPhotos: the photos and the client\'s switch', async () => {
  const sb = fakeSb({ rows: [ph('a', '2026-11-01'), ph('b', '2026-12-18')], profile: { photos_visible_to_trainer: false } });
  const r = await listProgressPhotos(sb, 'c1');
  assert.equal(r.visible, false);
  assert.deepEqual(r.photos.map((p) => p.id), ['b', 'a']);
  assert.ok(sb.calls.some((c) => c[0] === 'eq' && c[1] === 'progress_photos' && c[2] === 'client_id' && c[3] === 'c1'));
});

test('discussPhotoInChat: the direct thread, a text message with progress_photo_id', async () => {
  const sb = fakeSb();
  const conv = await discussPhotoInChat(sb, { otherUserId: 't1', photo: { id: 'p1', taken_on: '2026-12-19', angle: 'front' } });
  assert.equal(conv, 'conv1');
  assert.deepEqual(sb.calls.find((c) => c[0] === 'rpc').slice(1), ['start_direct_conversation', { p_other_user_id: 't1' }]);
  const ins = sb.calls.find((c) => c[0] === 'insert' && c[1] === 'messages')[2];
  assert.equal(ins.kind, 'text');
  assert.equal(ins.progress_photo_id, 'p1');
  assert.match(ins.body, /^Фото прогресса: \d+ \S+ · спереди$/);
  await assert.rejects(discussPhotoInChat(sb, { otherUserId: '', photo: { id: 'p1' } }), /когда у вас есть тренер/);
});

test('getPhotoNotification: the client name for the toast', async () => {
  const sb = fakeSb({ rows: [ph('p1', '2026-12-19')] });
  const n = await getPhotoNotification(sb, { kind: 'progress_photo', progress_photo_id: 'p1' });
  assert.equal(n?.clientName, 'Анна');
  assert.equal(photoNotificationText(n), 'Клиент Анна добавил фото прогресса');
  assert.equal(await getPhotoNotification(sb, { kind: 'message' }), null);
  assert.equal(photoNotificationText(null), 'Клиент добавил фото прогресса');
});

test('feedHtml: date blocks with caption, thumbs linking to the viewer, a grey box until the link is signed', () => {
  const list = [ph('a', '2026-11-01'), ph('b', '2026-12-18', 'side'), ph('c', '2026-12-18', 'front')];
  const h = feedHtml(list, { urls: { [`${ME}/c.webp`]: 'https://s/c?x=1&y=2' }, captions: { weights: [{ on: '2026-12-18', kg: 75 }] }, hrefOf: (p) => `#/photos/${p.id}`, now: NOW });
  assert.deepEqual([...h.matchAll(/data-photo-day="([^"]+)"/g)].map((m) => m[1]), ['2026-12-18', '2026-11-01']);
  assert.match(h, /<h3>18 дек<\/h3><p class="mut photo-caption" data-photo-caption>Вес 75 кг<\/p>/);
  assert.match(h, /href="#\/photos\/c"[^>]*>\s*<img class="photo-img" src="https:\/\/s\/c\?x=1&amp;y=2" alt="Фото 18 дек, спереди"/);
  assert.match(h, /href="#\/photos\/b"[^>]*>\s*<span class="photo-img photo-img-wait" role="img" aria-label="Фото 18 дек, сбоку">/);
  assert.equal(feedHtml([], { urls: {}, hrefOf: () => '' }), '');
});

test('compareHtml: two dates, slider (range moves the divider) or side by side, captions under each', () => {
  const list = [ph('a', '2026-10-01'), ph('b', '2026-12-18')];
  const s = compareHtml(list, { before: 'a', after: 'b', urls: {}, now: NOW, pos: 30, captions: { weights: [{ on: '2026-10-01', kg: 80 }] } });
  assert.match(s, /data-compare-mode="slider" style="--pos:30%"/);
  assert.match(s, /type="range"[^>]*value="30" data-compare-pos/);
  assert.match(s, /<b>До: 1 окт<\/b><span>Вес 80 кг<\/span>/);
  assert.match(s, /<option value="a" selected>1 окт · спереди<\/option>/);
  assert.match(s, /data-compare-set-mode="slider" aria-pressed="true"/);
  const side = compareHtml(list, { before: 'a', after: 'b', mode: 'side', urls: {}, now: NOW });
  assert.match(side, /data-compare-mode="side"/);
  assert.equal((side.match(/<figure>/g) || []).length, 2);
  assert.equal(compareHtml([list[0]], { before: 'a', after: 'a', urls: {} }), '');
});

test('viewerHtml: the client edits and deletes; the trainer only discusses', () => {
  const p = ph('a', '2026-12-18', 'back');
  const client = viewerHtml(p, { url: 'https://s/a', canEdit: true, canDiscuss: true, backHref: '#/photos', backLabel: 'Мои фотографии', now: NOW });
  assert.match(client, /<h1>18 дек · Сзади<\/h1>/);
  assert.match(client, /data-photo-discuss/);
  assert.match(client, /data-photo-delete/);
  const editing = viewerHtml(p, { canEdit: true, edit: { takenOn: '2026-12-18', angle: 'back' }, today: '2026-12-19', backHref: '#/photos', backLabel: 'x', now: NOW });
  assert.match(editing, /data-photo-edit-form/);
  assert.match(editing, /<option value="back" selected>Сзади<\/option>/);
  const trainer = viewerHtml(p, { url: 'https://s/a', canDiscuss: true, backHref: '#/trainees/c1/photos', backLabel: 'Фотографии клиента', now: NOW });
  assert.doesNotMatch(trainer, /data-photo-delete|data-photo-edit/);
  const noTrainer = viewerHtml(p, { canEdit: true, discussHint: 'Обсудить фото можно, когда у вас есть тренер', backHref: '#/photos', backLabel: 'x' });
  assert.doesNotMatch(noTrainer, /data-photo-discuss/);
  assert.match(noTrainer, /когда у вас есть тренер/);
});

test('photoTileHtml: «новое», the last date, hidden / empty states', () => {
  const s = tileSummary({ photos: [ph('a', '2026-12-18', 'front', '2026-12-18T10:00:00Z')], seenAt: null }, NOW);
  const h = photoTileHtml(s, { href: '#/trainees/c1/photos', thumb: 'https://s/a' });
  assert.match(h, /<a class="photo-tile is-new" href="#\/trainees\/c1\/photos" data-photo-tile="ready">/);
  assert.match(h, /data-photo-new>новое</);
  assert.match(h, /Последнее фото: 18 дек · 1 фото/);
  assert.match(photoTileHtml(tileSummary({ visible: false }), { href: '' }), /data-photo-tile="hidden"[\s\S]*скрыл/);
  assert.match(photoTileHtml(tileSummary({ photos: [] }), { href: '' }), /data-photo-tile="empty"/);
  assert.match(photoTileHtml(s, { href: '', loading: true }), /data-photo-tile="loading"/);
});

test('reminder, upload form, switch', () => {
  assert.equal(reminderHtml({ show: false, text: '' }), '');
  assert.match(reminderHtml({ show: true, text: 'Пора' }), /href="#\/photos"[\s\S]*data-photo-reminder-later/);
  const f = uploadFormHtml({ today: '2026-12-19', takenOn: '2026-12-19', angle: 'front' });
  assert.match(f, /type="date" data-photo-date value="2026-12-19" max="2026-12-19"/);
  assert.match(f, /value="front" data-photo-angle checked/);
  assert.match(f, /data-photo-save disabled/, 'nothing picked yet');
  assert.doesNotMatch(f, /capture=/);
  const phone = uploadFormHtml({ today: '2026-12-19', takenOn: '2026-12-01', angle: 'side', preview: 'blob:x', camera: true });
  assert.match(phone, /capture="environment"/);
  assert.doesNotMatch(phone, /data-photo-save disabled/);
  assert.match(visibilityToggleHtml({ visible: true }), /role="switch" data-photos-visible checked/);
  assert.match(visibilityToggleHtml({ visible: false }), /Фото видите только вы/);
});

test('chat: a discussed photo is a card that opens #/photos/<id>', () => {
  const m = { id: 'm1', sender_id: 't1', kind: 'text', body: 'Фото прогресса: 18 дек · спереди', progress_photo_id: 'p1', created_at: '2026-12-18T10:00:00Z' };
  const h = messageBubbleHtml(m, { mine: false });
  assert.match(h, /class="chat-workout-card chat-photo-card" data-shared-photo="p1" href="#\/photos\/p1"/);
  assert.match(h, /Открыть фото →/);
  assert.doesNotMatch(messageBubbleHtml({ ...m, progress_photo_id: null }, { mine: false }), /chat-photo-card/);
});
