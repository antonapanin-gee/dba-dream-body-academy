// раунд 2, правка 6 (DBA-M01/M02): avatar checks, crop geometry, initials, upload / remove.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_MAX_BYTES, avatarFileProblem, cropSquare, dragView, initials, avatarTone, safeAvatarUrl, avatarHtml,
  avatarPathFromUrl, avatarErrorMessage, uploadAvatar, removeAvatar,
} from '../js/supabase/avatar.js';
import { inboxItemHtml } from '../js/supabase/chat-view.js';

const ME = '11111111-1111-1111-1111-111111111111';
const PUB = (p) => `https://p.supabase.co/storage/v1/object/public/avatars/${p}`;

test('avatarFileProblem: jpg / png / webp up to 5 MB', () => {
  assert.equal(avatarFileProblem({ type: 'image/jpeg', size: 1000 }), '');
  assert.equal(avatarFileProblem({ type: 'image/png', size: AVATAR_MAX_BYTES }), '');
  assert.equal(avatarFileProblem({ type: 'image/webp', size: 10 }), '');
  assert.match(avatarFileProblem({ type: 'image/gif', size: 10 }), /JPG, PNG или WebP/);
  assert.match(avatarFileProblem({ type: 'image/heic', size: 10 }), /JPG, PNG или WebP/);
  assert.match(avatarFileProblem({ type: 'image/png', size: AVATAR_MAX_BYTES + 1 }), /больше 5 МБ/);
  assert.match(avatarFileProblem({ type: 'image/png', size: 0 }), /пустой/);
  assert.match(avatarFileProblem(null), /Выберите фото/);
});

test('cropSquare: the largest centred square at zoom 1; zoom and offsets stay inside the picture', () => {
  assert.deepEqual(cropSquare({ width: 1200, height: 800 }), { sx: 200, sy: 0, size: 800 });
  assert.deepEqual(cropSquare({ width: 800, height: 1200 }, { y: -1 }), { sx: 0, sy: 0, size: 800 });
  assert.deepEqual(cropSquare({ width: 800, height: 1200 }, { y: 1 }), { sx: 0, sy: 400, size: 800 });
  const z = cropSquare({ width: 1000, height: 1000 }, { zoom: 2, x: 1, y: -1 });
  assert.deepEqual(z, { sx: 500, sy: 0, size: 500 });
  const wild = cropSquare({ width: 1000, height: 500 }, { zoom: 99, x: 7, y: -7 });
  assert.ok(wild.size === 125 && wild.sx + wild.size <= 1000 && wild.sy >= 0, JSON.stringify(wild));
  assert.equal(cropSquare({ width: 300, height: 300 }, { zoom: 0.2 }).size, 300, 'zoom below 1 is 1');
});

test('dragView: dragging the picture right shows more of its left; clamped to the edges', () => {
  const img = { width: 1200, height: 800 };
  const v = dragView(img, { zoom: 1, x: 0, y: 0 }, 100, 0, 400);
  assert.ok(v.x < 0, 'moved towards the left part');
  assert.equal(v.y, 0, 'no vertical room at zoom 1');
  assert.equal(dragView(img, { zoom: 1, x: 0, y: 0 }, 10000, 0, 400).x, -1);
  assert.equal(dragView(img, { zoom: 1, x: 0, y: 0 }, -10000, 0, 400).x, 1);
  const zoomed = dragView(img, { zoom: 2, x: 0, y: 0 }, 0, -50, 400);
  assert.ok(zoomed.y > 0, 'zoomed in: vertical room appears');
});

test('initials / avatarTone: two letters, stable colour', () => {
  assert.equal(initials('Анна Петрова'), 'АП');
  assert.equal(initials('  ольга  '), 'О');
  assert.equal(initials('Мария Ивановна Тренер'), 'МТ');
  assert.equal(initials('Жан-Поль'), 'ЖП');
  assert.equal(initials(''), '?');
  assert.equal(initials(null), '?');
  assert.equal(avatarTone('Анна'), avatarTone('Анна'));
  assert.match(avatarTone('Анна'), /^#[0-9a-f]{6}$/);
});

test('avatarHtml: the photo (decorative) or the initials; only http(s) links; escaped', () => {
  const photo = avatarHtml({ name: 'Анна', url: PUB(`${ME}/a.webp`), size: 40 });
  assert.match(photo, /^<span class="dba-avatar" data-avatar="photo" style="width:40px;height:40px;font-size:16px" aria-hidden="true"><img src="https:\/\/p\.supabase\.co\/[^"]+" alt="" loading="lazy"/);
  const none = avatarHtml({ name: '<Анна> Петрова', url: null, size: 56, cls: 'x' });
  assert.match(none, /class="dba-avatar x" data-avatar="initials"/);
  assert.match(none, />АП<\/span>$/);
  assert.doesNotMatch(none, /<Анна>/);
  assert.match(avatarHtml({ name: 'A', url: 'javascript:alert(1)' }), /data-avatar="initials"/);
  assert.match(avatarHtml({ name: 'A', url: 'data:image/png;base64,AAAA' }), /data-avatar="initials"/);
  assert.equal(safeAvatarUrl(`https://x/${'a'.repeat(1100)}`), '');
  assert.match(avatarHtml({ name: 'A', url: 'https://x/a.png" onerror="x' }), /src="https:\/\/x\/a\.png&quot; onerror=&quot;x"/);
});

test('avatarPathFromUrl: only an object of this bucket inside the own folder', () => {
  assert.equal(avatarPathFromUrl(PUB(`${ME}/a.webp`), ME), `${ME}/a.webp`);
  assert.equal(avatarPathFromUrl(PUB(`${ME}/a.webp?t=1`), ME), `${ME}/a.webp`);
  assert.equal(avatarPathFromUrl(PUB('someone-else/a.webp'), ME), '');
  assert.equal(avatarPathFromUrl(PUB(`${ME}/../x/a.webp`), ME), '');
  assert.equal(avatarPathFromUrl('https://cdn.example.com/me.jpg', ME), '');
  assert.equal(avatarPathFromUrl(null, ME), '');
});

test('avatarErrorMessage: Russian texts', () => {
  assert.match(avatarErrorMessage({ message: 'The object exceeded the maximum allowed size' }), /слишком большое/);
  assert.match(avatarErrorMessage({ message: 'new row violates row-level security policy' }), /Нет доступа/);
  assert.match(avatarErrorMessage(new Error('Failed to fetch')), /Нет связи/);
});

/** A fake client recording storage and profile calls. */
/** @param {{ uploadError?: any, updateError?: any }} [o] */
function fakeSb({ uploadError = null, updateError = null } = {}) {
  const calls = [];
  const bucket = {
    upload: async (path, blob, opts) => { calls.push(['upload', path, blob.type, opts]); return { data: { path }, error: uploadError }; },
    getPublicUrl: (path) => ({ data: { publicUrl: PUB(path) } }),
    remove: async (paths) => { calls.push(['remove', paths]); return { data: [], error: null }; },
  };
  const profiles = {
    update(patch) { calls.push(['update', patch]); return this; },
    eq(c, v) { calls.push(['eq', c, v]); return this; },
    select() { return this; },
    single: async () => ({ data: updateError ? null : {}, error: updateError }),
  };
  return {
    calls,
    auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
    storage: { from: (b) => { calls.push(['bucket', b]); return bucket; } },
    from: (t) => { calls.push(['from', t]); return profiles; },
  };
}
const blob = (type = 'image/webp', size = 40000) => ({ type, size });

test('uploadAvatar: <me>/<random>.webp, avatar_url saved, the old own object removed', async () => {
  const sb = fakeSb();
  const url = await uploadAvatar(sb, /** @type {any} */ (blob()), { oldUrl: PUB(`${ME}/old.webp`) });
  const up = sb.calls.find((c) => c[0] === 'upload');
  assert.match(up[1], new RegExp(`^${ME}/[0-9a-f-]{36}\\.webp$`));
  assert.equal(up[2], 'image/webp');
  assert.equal(up[3].upsert, false);
  assert.equal(url, PUB(up[1]));
  assert.deepEqual(sb.calls.find((c) => c[0] === 'update')[1], { avatar_url: url });
  assert.ok(sb.calls.some((c) => c[0] === 'eq' && c[1] === 'id' && c[2] === ME));
  assert.deepEqual(sb.calls.find((c) => c[0] === 'remove')[1], [`${ME}/old.webp`]);
  assert.match((await uploadAvatar(fakeSb(), /** @type {any} */ (blob('image/jpeg')))), /\.jpg$/);
});

test('uploadAvatar: an outside old link is never removed; a wrong file is refused before any call', async () => {
  const sb = fakeSb();
  await uploadAvatar(sb, /** @type {any} */ (blob()), { oldUrl: 'https://cdn.example.com/me.jpg' });
  assert.ok(!sb.calls.some((c) => c[0] === 'remove'));
  const sb2 = fakeSb();
  await assert.rejects(uploadAvatar(sb2, /** @type {any} */ (blob('image/gif'))), /JPG, PNG или WebP/);
  assert.equal(sb2.calls.length, 0);
});

test('uploadAvatar: a failed profile update removes the just-uploaded object', async () => {
  const sb = fakeSb({ updateError: { message: 'new row violates row-level security policy' } });
  await assert.rejects(uploadAvatar(sb, /** @type {any} */ (blob())), /Нет доступа/);
  const up = sb.calls.find((c) => c[0] === 'upload');
  assert.deepEqual(sb.calls.find((c) => c[0] === 'remove')[1], [up[1]]);
  const sb2 = fakeSb({ uploadError: { message: 'Payload too large' } });
  await assert.rejects(uploadAvatar(sb2, /** @type {any} */ (blob())), /слишком большое/);
  assert.ok(!sb2.calls.some((c) => c[0] === 'update'));
});

test('removeAvatar: avatar_url = null and the own object removed', async () => {
  const sb = fakeSb();
  await removeAvatar(sb, { url: PUB(`${ME}/a.webp`) });
  assert.deepEqual(sb.calls.find((c) => c[0] === 'update')[1], { avatar_url: null });
  assert.deepEqual(sb.calls.find((c) => c[0] === 'remove')[1], [`${ME}/a.webp`]);
});

test('chat inbox row: the other party\'s avatar or initials; none for a group', () => {
  const row = { conversationId: 'c1', kind: 'direct', otherName: 'Анна Петрова', otherAvatarUrl: PUB(`${ME}/a.webp`), unreadCount: 0 };
  assert.match(inboxItemHtml(row), /data-avatar="photo"[^>]*><img src="https:\/\/p\.supabase\.co/);
  assert.match(inboxItemHtml({ ...row, otherAvatarUrl: '' }), /data-avatar="initials"[^>]*>АП</);
  assert.match(inboxItemHtml({ ...row, kind: 'group', title: 'Группа клуба' }), /data-avatar="initials"[^>]*>ГК</);
});
