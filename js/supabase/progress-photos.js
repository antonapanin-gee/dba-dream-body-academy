// @ts-check
// DBA-M08, раунд 2, правка 7 (owner-approved 2026-12-19): «Мои фотографии» —
// progress photos before / after. The client uploads a photo with a date and an
// angle; the page shrinks it (progress-photo-image.js) and stores it in the
// PRIVATE bucket `progress-photos` (<client id>/<random>.<ext>); a row in
// progress_photos keeps the date and the angle. Photos are shown by short-lived
// signed links. Who sees them is decided by the database (migration
// 20261219150000): the client, and their active trainer while
// profiles.photos_visible_to_trainer is on. Errors are thrown in Russian.
import { unwrap } from './client.js';

export const PHOTO_BUCKET = 'progress-photos';
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** The picked file (before shrinking): phones take big photos. */
export const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
/** The long side after shrinking. */
export const PHOTO_LONG_SIDE = 1600;
/** The bucket limit; the shrunk photo must fit. */
export const PHOTO_UPLOAD_MAX_BYTES = 3 * 1024 * 1024;
/** The soft reminder «добавьте фото» after this many days. */
export const REMINDER_DAYS = 14;
export const ANGLES = Object.freeze([
  Object.freeze({ code: 'front', label: 'Спереди' }),
  Object.freeze({ code: 'side', label: 'Сбоку' }),
  Object.freeze({ code: 'back', label: 'Сзади' }),
]);
const PHOTO_COLUMNS = 'id, client_id, taken_on, angle, storage_path, width, height, created_at';
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const DAY_MS = 86400000;

/** @typedef {{ id: string, client_id: string, taken_on: string, angle: string, storage_path: string, width?: number | null, height?: number | null, created_at: string }} Photo */
/** @typedef {{ on: string, kg: number }} Weight */
/** @typedef {{ on?: string, chest?: number, waist?: number, belly?: number, hips?: number, arm?: number, thigh?: number }} Measures */

// ------------------------------------------------------------------ pure helpers

/** «Спереди» / «Сбоку» / «Сзади». @param {string | null | undefined} code */
export function angleLabel(code) {
  return ANGLES.find((a) => a.code === code)?.label || 'Без ракурса';
}

/** The local calendar day YYYY-MM-DD. @param {Date} [now] */
export function localDay(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** «19 дек», with the year when it is not this year. @param {string | null | undefined} on @param {Date} [now] */
export function photoDateText(on, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(on || ''));
  if (!m) return 'без даты';
  const text = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
  return Number(m[1]) === now.getFullYear() ? text : `${text} ${m[1]}`;
}

/**
 * Russian message for a file that cannot be a progress photo, or ''.
 * @param {{ type?: string, size?: number } | null | undefined} file
 */
export function photoFileProblem(file) {
  if (!file) return 'Выберите фото';
  if (!PHOTO_TYPES.includes(String(file.type || '').toLowerCase())) return 'Подойдёт фото в формате JPG, PNG или WebP';
  if (!(Number(file.size) > 0)) return 'Файл пустой — выберите другое фото';
  if (Number(file.size) > PHOTO_MAX_BYTES) return 'Фото больше 20 МБ — выберите поменьше';
  return '';
}

/** Russian message for a wrong date / angle, or ''. @param {{ takenOn?: string, angle?: string }} p @param {Date} [now] */
export function photoMetaProblem({ takenOn, angle }, now = new Date()) {
  if (!ANGLES.some((a) => a.code === angle)) return 'Выберите ракурс: спереди, сбоку или сзади';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(takenOn || '')) || Number.isNaN(Date.parse(`${takenOn}T00:00:00Z`))) return 'Укажите дату фото';
  if (String(takenOn) > localDay(now)) return 'Дата фото не может быть в будущем';
  if (String(takenOn) < '2000-01-01') return 'Проверьте дату фото';
  return '';
}

/** The size to shrink to: the long side at most `max`, never enlarged. @param {number} w @param {number} h @param {number} [max] */
export function fitWithin(w, h, max = PHOTO_LONG_SIDE) {
  const W = Math.max(1, Math.round(Number(w) || 1));
  const H = Math.max(1, Math.round(Number(h) || 1));
  const k = Math.min(1, max / Math.max(W, H));
  return { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)) };
}

/** Angle order inside one day. @param {string} a */
const angleRank = (a) => { const i = ANGLES.findIndex((x) => x.code === a); return i < 0 ? 9 : i; };

/**
 * The feed: one group per date, newest date first; inside a date front, side, back.
 * @param {Photo[]} photos @returns {Array<{ on: string, photos: Photo[] }>}
 */
export function groupByDate(photos) {
  /** @type {Map<string, Photo[]>} */
  const by = new Map();
  for (const p of photos || []) {
    const on = String(p.taken_on || '').slice(0, 10);
    if (!by.has(on)) by.set(on, []);
    by.get(on)?.push(p);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([on, list]) => ({ on, photos: list.sort((a, b) => angleRank(a.angle) - angleRank(b.angle) || String(a.created_at).localeCompare(String(b.created_at))) }));
}

/** Newest first by date, then by upload time. @param {Photo[]} photos */
export function sortPhotos(photos) {
  return [...(photos || [])].sort((a, b) => String(b.taken_on).localeCompare(String(a.taken_on)) || String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * The weight on a date: the last record on or before that day; else the first
 * one within 7 days after. @param {Weight[]} weights @param {string} on @returns {Weight | null}
 */
export function weightOn(weights, on) {
  const list = [...(weights || [])].filter((w) => w && w.on && Number.isFinite(Number(w.kg))).sort((a, b) => a.on.localeCompare(b.on));
  let best = null;
  for (const w of list) if (w.on <= on) best = w;
  if (best) return best;
  const after = list.find((w) => w.on > on);
  if (after && (Date.parse(after.on) - Date.parse(on)) / DAY_MS <= 7) return after;
  return null;
}

/** The girths taken on or before a date (the questionnaire keeps the latest set). @param {Measures | null | undefined} m @param {string} on */
export function measuresOn(m, on) {
  if (!m || !m.on || m.on > on) return null;
  const keys = /** @type {const} */ (['waist', 'hips', 'chest', 'belly', 'arm', 'thigh']);
  return keys.some((k) => Number.isFinite(Number(m[k])) && m[k] != null) ? m : null;
}

/** @param {number} n */
const num = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');

/**
 * The caption under a date: «Вес 72,5 кг · талия 70 · бёдра 98 · грудь 95 см».
 * The day of a record is added when it is not the photo's day.
 * @param {string} on @param {{ weights?: Weight[], measures?: Measures | null }} ctx @param {Date} [now]
 * @returns {string}
 */
export function captionFor(on, { weights = [], measures = null } = {}, now = new Date()) {
  const parts = [];
  const w = weightOn(weights, on);
  if (w) parts.push(`Вес ${num(w.kg)} кг${w.on !== on ? ` (${photoDateText(w.on, now)})` : ''}`);
  const m = measuresOn(measures, on);
  if (m) {
    const labels = /** @type {const} */ ([['waist', 'талия'], ['hips', 'бёдра'], ['chest', 'грудь']]);
    const g = labels.filter(([k]) => m[k] != null && Number.isFinite(Number(m[k]))).map(([k, l]) => `${l} ${num(Number(m[k]))}`);
    if (g.length) parts.push(`${g.join(' · ')} см${m.on !== on ? ` (замеры ${photoDateText(m.on, now)})` : ''}`);
  }
  return parts.join(' · ');
}

/**
 * The soft reminder: no photo yet, or the last one is 14+ days old; hidden for
 * 14 days after «Позже». @param {Photo[]} photos @param {{ now?: Date, dismissedAt?: string | null }} [o]
 * @returns {{ show: boolean, days: number | null, text: string }}
 */
export function reminderState(photos, { now = new Date(), dismissedAt = null } = {}) {
  if (dismissedAt && !Number.isNaN(Date.parse(dismissedAt)) && (now.getTime() - Date.parse(dismissedAt)) / DAY_MS < REMINDER_DAYS) {
    return { show: false, days: null, text: '' };
  }
  const last = sortPhotos(photos)[0];
  if (!last) return { show: true, days: null, text: 'Начните фотодневник: фото спереди, сбоку и сзади — потом будет видно, как меняется форма.' };
  const days = Math.floor((Date.parse(`${localDay(now)}T00:00:00Z`) - Date.parse(`${String(last.taken_on).slice(0, 10)}T00:00:00Z`)) / DAY_MS);
  if (days < REMINDER_DAYS) return { show: false, days, text: '' };
  return { show: true, days, text: `Последнее фото — ${photoDateText(last.taken_on, now)}. Пора добавить новое, чтобы увидеть прогресс.` };
}

/**
 * The trainer's tile: «скрыто», «пока нет фото», or the count, the last date and «новое».
 * @param {{ photos?: Photo[], visible?: boolean, seenAt?: string | null }} p @param {Date} [now]
 * @returns {{ state: 'hidden' | 'empty' | 'ready', count: number, lastOn: string, lastText: string, isNew: boolean, newCount: number }}
 */
export function tileSummary({ photos = [], visible = true, seenAt = null }, now = new Date()) {
  if (!visible) return { state: 'hidden', count: 0, lastOn: '', lastText: '', isNew: false, newCount: 0 };
  const list = sortPhotos(photos);
  if (!list.length) return { state: 'empty', count: 0, lastOn: '', lastText: '', isNew: false, newCount: 0 };
  const seen = seenAt ? Date.parse(seenAt) : NaN;
  const newCount = list.filter((p) => Number.isNaN(seen) || Date.parse(p.created_at) > seen).length;
  return { state: 'ready', count: list.length, lastOn: list[0].taken_on, lastText: photoDateText(list[0].taken_on, now), isNew: newCount > 0, newCount };
}

/**
 * The default «до / после»: the angle of the newest photo, its oldest and its newest photo.
 * @param {Photo[]} photos @returns {{ before: string, after: string, angle: string } | null}
 */
export function defaultCompare(photos) {
  const list = sortPhotos(photos);
  if (list.length < 2) return null;
  for (const angle of [list[0].angle, ...ANGLES.map((a) => a.code)]) {
    const same = list.filter((p) => p.angle === angle);
    if (same.length >= 2 && same[0].taken_on !== same[same.length - 1].taken_on) {
      return { before: same[same.length - 1].id, after: same[0].id, angle };
    }
  }
  return { before: list[list.length - 1].id, after: list[0].id, angle: list[0].angle };
}

/** The chat message text: «Фото прогресса: 19 дек · спереди». @param {{ taken_on?: string, angle?: string }} photo @param {Date} [now] */
export function photoChatText(photo, now = new Date()) {
  return `Фото прогресса: ${photoDateText(photo?.taken_on, now)} · ${angleLabel(photo?.angle).toLowerCase()}`;
}

/** Russian text for a Storage / database error. @param {any} err */
export function photoErrorMessage(err) {
  const msg = String(err?.message || err || '');
  if (/maximum allowed size|payload too large|too large|413/i.test(msg)) return 'Фото слишком большое — выберите другое';
  if (/mime|content type|invalid_mime/i.test(msg)) return 'Подойдёт фото в формате JPG, PNG или WebP';
  if (/row-level security|permission denied|unauthorized|42501|403/i.test(msg)) return 'Нет доступа к фотографиям';
  if (/progress_photos_taken_on_chk|check constraint/i.test(msg)) return 'Проверьте дату фото';
  if (/failed to fetch|network|load failed/i.test(msg)) return 'Нет связи — попробуйте ещё раз';
  return msg ? `Не удалось сохранить фото: ${msg}` : 'Не удалось сохранить фото';
}

/** @param {string} type */
const extOf = (type) => (type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg');

// ------------------------------------------------------------------ Supabase

/** @param {any} sb */
async function me(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Войдите в аккаунт');
  return user;
}

/**
 * The photos of a client (newest first) and whether the trainer may see them.
 * For a trainer with the switch off the list is empty and `visible` false.
 * @param {any} sb @param {string} [clientId] defaults to the signed-in user
 * @returns {Promise<{ clientId: string, visible: boolean, photos: Photo[] }>}
 */
export async function listProgressPhotos(sb, clientId) {
  const id = clientId || (await me(sb)).id;
  const [profile, rows] = await Promise.all([
    sb.from('profiles').select('photos_visible_to_trainer').eq('id', id).maybeSingle(),
    sb.from('progress_photos').select(PHOTO_COLUMNS).eq('client_id', id)
      .order('taken_on', { ascending: false }).order('created_at', { ascending: false }).limit(200),
  ]);
  const visible = unwrap(profile)?.photos_visible_to_trainer !== false;
  return { clientId: id, visible, photos: sortPhotos(unwrap(rows) || []) };
}

/** One photo (RLS decides). @param {any} sb @param {string} id @returns {Promise<Photo | null>} */
export async function getProgressPhoto(sb, id) {
  return unwrap(await sb.from('progress_photos').select(PHOTO_COLUMNS).eq('id', id).maybeSingle()) ?? null;
}

/**
 * The weights and girths that caption the dates (both readable by the client and
 * their active trainer). @param {any} sb @param {string} clientId
 * @returns {Promise<{ weights: Weight[], measures: Measures | null }>}
 */
export async function loadPhotoCaptions(sb, clientId) {
  const [w, intake] = await Promise.all([
    sb.from('body_measurements').select('measured_at, weight_kg').eq('client_id', clientId)
      .order('measured_at', { ascending: false }).limit(200),
    sb.from('client_intakes').select('answers').eq('client_id', clientId).maybeSingle(),
  ]);
  const weights = (w.error ? [] : w.data || []).map((/** @type {any} */ r) => ({ on: localDay(new Date(r.measured_at)), kg: Number(r.weight_kg) }));
  const m = intake.error ? null : intake.data?.answers?.measures;
  return { weights, measures: m && typeof m === 'object' ? m : null };
}

/**
 * Signed links (1 hour) for the given objects: { path: url }.
 * @param {any} sb @param {string[]} paths @param {number} [expiresIn]
 */
export async function signPhotoUrls(sb, paths, expiresIn = 3600) {
  const list = [...new Set((paths || []).filter(Boolean))];
  /** @type {Record<string, string>} */
  const out = {};
  if (!list.length) return out;
  const { data, error } = await sb.storage.from(PHOTO_BUCKET).createSignedUrls(list, expiresIn);
  if (error) throw new Error(photoErrorMessage(error));
  for (const r of data || []) if (r?.path && r?.signedUrl && !r.error) out[r.path] = r.signedUrl;
  return out;
}

/**
 * Uploads a shrunk photo and saves its date and angle; the object is removed
 * again if the row cannot be saved. @param {any} sb @param {Blob} blob
 * @param {{ takenOn: string, angle: string, width?: number, height?: number }} meta
 * @returns {Promise<Photo>}
 */
export async function uploadProgressPhoto(sb, blob, { takenOn, angle, width, height }) {
  const problem = photoMetaProblem({ takenOn, angle });
  if (problem) throw new Error(problem);
  if (!blob || !PHOTO_TYPES.includes(String(blob.type))) throw new Error('Подойдёт фото в формате JPG, PNG или WebP');
  if (blob.size > PHOTO_UPLOAD_MAX_BYTES) throw new Error('Фото слишком большое — выберите другое');
  const user = await me(sb);
  const rand = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const path = `${user.id}/${rand}.${extOf(blob.type)}`;
  const bucket = sb.storage.from(PHOTO_BUCKET);
  const { error } = await bucket.upload(path, blob, { contentType: blob.type, cacheControl: '3600', upsert: false });
  if (error) throw new Error(photoErrorMessage(error));
  try {
    const row = { taken_on: takenOn, angle, storage_path: path, width: width ? Math.round(width) : null, height: height ? Math.round(height) : null };
    return unwrap(await sb.from('progress_photos').insert(row).select(PHOTO_COLUMNS).single());
  } catch (err) {
    await bucket.remove([path]).catch(() => null);
    throw new Error(photoErrorMessage(err));
  }
}

/** Change the date / angle of an own photo. @param {any} sb @param {string} id @param {{ takenOn: string, angle: string }} meta */
export async function updateProgressPhoto(sb, id, { takenOn, angle }) {
  const problem = photoMetaProblem({ takenOn, angle });
  if (problem) throw new Error(problem);
  try {
    return unwrap(await sb.from('progress_photos').update({ taken_on: takenOn, angle }).eq('id', id).select(PHOTO_COLUMNS).single());
  } catch (err) { throw new Error(photoErrorMessage(err)); }
}

/** Delete an own photo: the row, then the object. @param {any} sb @param {{ id: string, storage_path: string }} photo */
export async function deleteProgressPhoto(sb, photo) {
  try {
    unwrap(await sb.from('progress_photos').delete().eq('id', photo.id).select('id').single());
  } catch (err) { throw new Error(photoErrorMessage(err)); }
  await sb.storage.from(PHOTO_BUCKET).remove([photo.storage_path]).catch(() => null);
  return true;
}

/** «Показывать мои фотографии тренеру». @param {any} sb @param {boolean} visible */
export async function setPhotosVisible(sb, visible) {
  const user = await me(sb);
  const row = unwrap(await sb.from('profiles').update({ photos_visible_to_trainer: Boolean(visible) }).eq('id', user.id)
    .select('photos_visible_to_trainer').single());
  return row?.photos_visible_to_trainer !== false;
}

/** When the trainer last opened the client's photos (null = never). @param {any} sb @param {string} clientId */
export async function getPhotosSeen(sb, clientId) {
  const { data, error } = await sb.from('progress_photo_seen').select('seen_at').eq('client_id', clientId).maybeSingle();
  if (error) return null;
  return data?.seen_at ?? null;
}

/** The trainer opened the photos: newer ones are no longer «новое». @param {any} sb @param {string} clientId */
export async function markPhotosSeen(sb, clientId) {
  const user = await me(sb);
  return unwrap(await sb.from('progress_photo_seen')
    .upsert({ trainer_id: user.id, client_id: clientId, seen_at: new Date().toISOString() }, { onConflict: 'trainer_id,client_id' })
    .select('seen_at').single())?.seen_at ?? null;
}

/**
 * «Обсудить в чате»: opens (or reuses) the direct thread with the other side
 * (the trainer for a client, the client for a trainer) and posts the photo card.
 * @param {any} sb @param {{ otherUserId: string, photo: { id: string, taken_on?: string, angle?: string } }} p
 * @returns {Promise<string>} the conversation id
 */
export async function discussPhotoInChat(sb, { otherUserId, photo }) {
  if (!otherUserId) throw new Error('Обсудить фото можно, когда у вас есть тренер');
  try {
    const conversationId = unwrap(await sb.rpc('start_direct_conversation', { p_other_user_id: otherUserId }));
    unwrap(await sb.from('messages').insert({ conversation_id: conversationId, kind: 'text', body: photoChatText(photo), progress_photo_id: photo.id })
      .select('id').single());
    return conversationId;
  } catch (err) {
    const msg = String(/** @type {any} */ (err)?.message || err);
    if (/42501|active trainer|row-level security/i.test(msg)) throw new Error('Обсудить фото можно только клиенту и его тренеру');
    throw new Error(`Не удалось открыть чат: ${msg}`);
  }
}

/**
 * M12: the toast for «клиент добавил фото» — the client's name (RLS: the trainer
 * reads their active client's profile and photo). @param {any} sb
 * @param {{ kind?: string, progress_photo_id?: string | null }} n
 */
export async function getPhotoNotification(sb, n) {
  if (n?.kind !== 'progress_photo' || !n.progress_photo_id) return null;
  const photo = await getProgressPhoto(sb, n.progress_photo_id).catch(() => null);
  if (!photo) return null;
  const profile = unwrap(await sb.from('profiles').select('full_name').eq('id', photo.client_id).maybeSingle());
  return { clientId: photo.client_id, clientName: profile?.full_name || null, photoId: photo.id };
}

/** @param {{ clientName?: string | null } | null} info */
export function photoNotificationText(info) {
  return `${info?.clientName ? `Клиент ${info.clientName}` : 'Клиент'} добавил фото прогресса`;
}
